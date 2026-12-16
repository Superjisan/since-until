const UNITS = ['years', 'months', 'days', 'hours', 'minutes', 'seconds'] as const;
const ID = /^(?:[A-Za-z0-9_-]{12}|[a-f0-9]{32})$/;
const OVERSIZED = Symbol('oversized');
type Mode = 'auto' | 'show' | 'hide';
type Clock = { name: string; target: number; modes: Record<typeof UNITS[number], Mode> };

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

function validateClock(value: unknown): Clock | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.name !== 'string' || input.name.length > 60) return null;
  if (typeof input.target !== 'number' || !Number.isSafeInteger(input.target) || Math.abs(input.target) > 8640000000000000) return null;
  if (!input.modes || typeof input.modes !== 'object' || Array.isArray(input.modes)) return null;
  if (Object.keys(input.modes).some((unit) => !UNITS.some((allowed) => allowed === unit))) return null;
  const inputModes = input.modes as Record<string, unknown>;
  const modes = {} as Clock['modes'];
  for (const unit of UNITS) {
    const mode = inputModes[unit] ?? 'auto';
    if (mode !== 'auto' && mode !== 'show' && mode !== 'hide') return null;
    modes[unit] = mode;
  }
  return { name: input.name.trim(), target: input.target, modes };
}

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Empty body');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2048) { await reader.cancel(); return OVERSIZED; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/s/')) {
      if (!ID.test(url.pathname.slice(3))) return new Response('Clock not found', { status: 404 });
      return env.ASSETS.fetch(new Request(new URL('/', url), request));
    }
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if (url.pathname === '/api/config' && request.method === 'GET') return json({
        sitekey: env.TURNSTILE_SITEKEY,
        measurementId: url.hostname === 'sinceuntil.com' ? (env.GA_MEASUREMENT_ID || '') : '',
      });
      if (url.pathname === '/api/clocks') {
        if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { allow: 'POST' });
        const origin = request.headers.get('origin');
        if (origin && origin !== url.origin) return json({ error: 'Cross-origin requests are not allowed' }, 403);
        if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return json({ error: 'Use application/json' }, 415);
        const { success } = await env.SHARE_LIMITER.limit({ key: request.headers.get('cf-connecting-ip') || 'local' });
        if (!success) return json({ error: 'Too many links. Please try again in a minute.' }, 429, { 'retry-after': '60' });
        let body;
        try { body = await readBody(request); } catch { return json({ error: 'Invalid JSON' }, 400); }
        if (body === OVERSIZED) return json({ error: 'Request is too large' }, 413);
        const clock = validateClock(body);
        if (!clock) return json({ error: 'Invalid clock. Choose a valid name, date, and units.' }, 400);
        const token = request.headers.get('x-turnstile-token');
        if (!token || token.length > 2048 || !env.TURNSTILE_SECRET) return json({ error: 'Please complete bot verification.' }, 403);
        let verified = false;
        try {
          const fields = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
          const ip = request.headers.get('cf-connecting-ip');
          if (ip) fields.set('remoteip', ip);
          const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST', body: fields, signal: AbortSignal.timeout(10000),
          });
          const result = await response.json<{ success: boolean; hostname: string; action: string }>();
          verified = response.ok && result.success === true && result.action === 'save_clock' &&
            env.TURNSTILE_HOSTNAMES.split(',').includes(result.hostname);
        } catch {}
        if (!verified) return json({ error: 'Bot verification failed. Please try again.' }, 403);
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(clock)));
        const fingerprint = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const existing = await env.DB.prepare('SELECT id FROM clocks WHERE fingerprint = ?').bind(fingerprint).first<{ id: string }>();
        if (existing) return json({ id: existing.id, url: `${url.origin}/s/${existing.id}` });
        for (let attempt = 0; attempt < 3; attempt++) {
          const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(9))))
            .replaceAll('+', '-').replaceAll('/', '_');
          const result = await env.DB.prepare('INSERT INTO clocks (id, name, target, modes, fingerprint) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
            .bind(id, clock.name, clock.target, JSON.stringify(clock.modes), fingerprint).run();
          if (result.meta.changes > 0) return json({ id, url: `${url.origin}/s/${id}` }, 201);
          const duplicate = await env.DB.prepare('SELECT id FROM clocks WHERE fingerprint = ?').bind(fingerprint).first<{ id: string }>();
          if (duplicate) return json({ id: duplicate.id, url: `${url.origin}/s/${duplicate.id}` });
        }
        throw new Error('Could not allocate a unique clock ID');
      }
      const match = url.pathname.match(/^\/api\/clocks\/([^/]+)$/);
      if (!match || !ID.test(match[1])) return json({ error: 'Clock not found' }, 404);
      if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { allow: 'GET' });
      const row = await env.DB.prepare('SELECT name, target, modes FROM clocks WHERE id = ?').bind(match[1]).first<{ name: string; target: number; modes: string }>();
      if (!row) return json({ error: 'Clock not found' }, 404);
      return json({ name: row.name, target: row.target, modes: JSON.parse(row.modes) });
    } catch (error) {
      if (String(error).includes('clock_quota_exceeded')) return json({ error: 'New saved links are temporarily paused. Existing links still work.' }, 429, { 'retry-after': '3600' });
      console.error(JSON.stringify({ event: 'clock_api_failed', message: String(error) }));
      return json({ error: 'Saved clocks are temporarily unavailable. Please try again.' }, 503);
    }
  }
} satisfies ExportedHandler<Env>;

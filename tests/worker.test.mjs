import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';

const output = '.cloudflare/output/v1/workers/default';
const config = JSON.parse(await readFile(`${output}/worker.config.json`, 'utf8'));
config.manifest = { mainModule: 'index.js', modules: {
  'index.js': { type: 'esm', contents: await readFile(`${output}/bundle/index.js`, 'utf8') },
} };
config.env.DB = { type: 'd1', id: 'test-clocks' };
config.assets.directory = `${output}/assets`;
config.assets.hasUserWorker = true;
config.env.TURNSTILE_SECRET = { type: 'text', value: 'test-only-secret' };
config.env.GA_MEASUREMENT_ID = { type: 'text', value: 'G-TESTONLY' };
const usedTokens = new Set();
const mf = new Miniflare({ workers: [{ config, dev: { stripCfConnectingIp: false, outboundService: {
  type: 'fetcher', handler: async (request) => {
    assert.equal(request.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const fields = new URLSearchParams(await request.text());
    assert.equal(fields.get('secret'), 'test-only-secret');
    const token = fields.get('response');
    const success = token?.startsWith('valid-') && !usedTokens.has(token);
    usedTokens.add(token);
    return Response.json({ success, action: token === 'valid-wrong-action' ? 'other' : 'save_clock', hostname: token === 'valid-localhost' ? 'localhost' : 'sinceuntil.com' });
  },
} } }] });
let ip = 0;
const modes = { years: 'show', months: 'auto', days: 'auto', hours: 'hide', minutes: 'auto', seconds: 'show' };
const clock = { name: 'Launch <script> & friends', target: Date.parse('2029-01-20T12:00:07.123-05:00'), modes };
const create = (value = clock, headers = {}) => mf.dispatchFetch('https://sinceuntil.com/api/clocks', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': `192.0.2.${++ip}`, 'x-turnstile-token': `valid-${ip}`, ...headers },
  body: JSON.stringify(value),
});

before(async () => {
  const db = await mf.getD1Database('DB');
  for (const file of (await readdir('migrations')).filter((file) => file.endsWith('.sql')).sort()) {
    const statements = (await readFile(`migrations/${file}`, 'utf8')).split(/;\s*\n(?=(?:CREATE|ALTER|INSERT|DROP)\b)/).filter((sql) => sql.trim());
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
});
after(() => mf.dispose());

test('public configuration serves the measurement ID only on the production hostname', async () => {
  const response = await mf.dispatchFetch('https://sinceuntil.com/api/config');
  const config = await response.json();
  assert.equal(config.measurementId, 'G-TESTONLY');
  assert.equal(config.TURNSTILE_SECRET, undefined);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const local = await mf.dispatchFetch('http://localhost/api/config');
  assert.equal((await local.json()).measurementId, '');
});

test('D1 persists the exact instant, name, and unit settings across requests', async () => {
  const response = await create();
  assert.equal(response.status, 201);
  const { id, url } = await response.json();
  assert.match(id, /^[A-Za-z0-9_-]{12}$/);
  assert.equal(url, `https://sinceuntil.com/s/${id}`);
  const page = await mf.dispatchFetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /src="\/js\/app.js"/);
  for (let i = 0; i < 2; i++) {
    const loaded = await mf.dispatchFetch(`https://sinceuntil.com/api/clocks/${id}`);
    assert.equal(loaded.status, 200);
    assert.deepEqual(await loaded.json(), clock);
  }
  const update = await mf.dispatchFetch(`https://sinceuntil.com/api/clocks/${id}`, { method: 'PUT', body: '{}' });
  assert.equal(update.status, 405);
  const stored = await (await mf.getD1Database('DB')).prepare('SELECT COUNT(*) AS count FROM clocks WHERE id = ?').bind(id).first();
  assert.equal(stored.count, 1);
});

test('past instants and epoch zero are valid and unspecified units default to auto', async () => {
  for (const target of [-47132064000000, 0]) {
    const response = await create({ name: "Rome's end", target, modes: {} });
    assert.equal(response.status, 201);
    const { id } = await response.json();
    const saved = await (await mf.dispatchFetch(`https://sinceuntil.com/api/clocks/${id}`)).json();
    assert.equal(saved.target, target);
    assert.equal(saved.modes.seconds, 'auto');
  }
});

test('identical clocks reuse a saved link without writing another row', async () => {
  const db = await mf.getD1Database('DB');
  const before = await db.prepare('SELECT total_count, daily_count FROM clock_save_limits').first();
  const first = await create({ ...clock, name: 'Repeated click' });
  const second = await create({ ...clock, name: 'Repeated click' });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.deepEqual(await first.json(), await second.json());
  const after = await db.prepare('SELECT total_count, daily_count FROM clock_save_limits').first();
  assert.equal(after.total_count, before.total_count + 1);
  assert.equal(after.daily_count, before.daily_count + 1);
});

test('daily and total database caps block new clocks while existing clocks remain available', async () => {
  const db = await mf.getD1Database('DB');
  const counters = await db.prepare('SELECT * FROM clock_save_limits').first();
  try {
    for (const column of ['daily_count', 'total_count']) {
      await db.prepare(`UPDATE clock_save_limits SET ${column} = ? WHERE id = 1`).bind(column === 'daily_count' ? 1000 : 100000).run();
      const response = await create({ ...clock, name: 'Over cap ' + column });
      assert.equal(response.status, 429);
      assert.match((await response.json()).error, /paused/);
      const duplicate = await create(clock);
      assert.equal(duplicate.status, 200);
      const { id } = await duplicate.json();
      assert.equal((await mf.dispatchFetch(`https://sinceuntil.com/api/clocks/${id}`)).status, 200);
      await db.prepare('UPDATE clock_save_limits SET total_count = ?, day = ?, daily_count = ? WHERE id = 1')
        .bind(counters.total_count, counters.day, counters.daily_count).run();
    }
  } finally {
    await db.prepare('UPDATE clock_save_limits SET total_count = ?, day = ?, daily_count = ? WHERE id = 1')
      .bind(counters.total_count, counters.day, counters.daily_count).run();
  }
});

test('invalid dates and settings are rejected before reaching storage', async () => {
  for (const value of [null, [], { ...clock, name: 'x'.repeat(61) }, { ...clock, target: '123' }, { ...clock, target: 8640000000000001 }, { ...clock, target: 1.1 }, { ...clock, modes: { seconds: 'bad' } }, { ...clock, modes: { typo: 'show' } }]) {
    assert.equal((await create(value)).status, 400);
  }
});

test('request bodies are bounded and malformed JSON is rejected', async () => {
  assert.equal((await create({ ...clock, name: 'x'.repeat(3000) })).status, 413);
  const response = await mf.dispatchFetch('https://sinceuntil.com/api/clocks', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.200' }, body: '{',
  });
  assert.equal(response.status, 400);
});

test('cross-origin writes and incorrect content types are rejected', async () => {
  assert.equal((await create(clock, { origin: 'https://other.example' })).status, 403);
  assert.equal((await create(clock, { 'content-type': 'text/plain' })).status, 415);
});

test('missing links and unknown API paths return JSON 404s', async () => {
  for (const path of ['/api/clocks/not-valid', `/api/clocks/${'0'.repeat(32)}`, '/api/unknown']) {
    const response = await mf.dispatchFetch(`https://sinceuntil.com${path}`);
    assert.equal(response.status, 404);
    assert.ok((await response.json()).error);
  }
});

test('link creation is rate limited per IP', async () => {
  const headers = { 'cf-connecting-ip': '192.0.2.250' };
  for (let i = 0; i < 10; i++) assert.equal((await create(clock, headers)).status, 200);
  const response = await create(clock, headers);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '60');
});

test('only public assets are served', async () => {
  const response = await mf.dispatchFetch('https://sinceuntil.com/');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /id="share-button"/);
  for (const path of ['/worker/index.ts', '/migrations/0001_clocks.sql', '/package.json', '/.git/config']) {
    assert.equal((await mf.dispatchFetch(`https://sinceuntil.com${path}`)).status, 404);
  }
});

test('bot verification rejects missing, invalid, replayed, wrong-action, and localhost tokens before database writes', async () => {
  const db = await mf.getD1Database('DB');
  const before = await db.prepare('SELECT total_count FROM clock_save_limits').first();
  for (const token of ['', 'bad', 'valid-wrong-action', 'valid-localhost']) {
    assert.equal((await create(clock, { 'x-turnstile-token': token })).status, 403);
  }
  assert.equal((await create(clock, { 'x-turnstile-token': 'valid-once' })).status, 200);
  assert.equal((await create(clock, { 'x-turnstile-token': 'valid-once' })).status, 403);
  assert.deepEqual(await db.prepare('SELECT total_count FROM clock_save_limits').first(), before);
});

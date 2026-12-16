import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile('js/analytics.js', 'utf8');
async function track(url, options = {}) {
  const scripts = [];
  const window = {};
  let requests = 0;
  await vm.runInNewContext(source, {
    location: new URL(url), window, URL,
    document: {
      title: 'Personal birthday',
      referrer: 'https://example.com/s/private?name=Personal#date',
      createElement: () => ({}), head: { appendChild: (script) => scripts.push(script) },
    },
    fetch: async () => {
      requests++;
      if (options.offline) throw new Error('offline');
      return { ok: true, json: async () => ({ measurementId: options.id ?? 'G-TESTONLY' }) };
    },
  });
  return { scripts, requests, events: (window.dataLayer || []).map((args) => Array.from(args)) };
}

test('Analytics strips clock details and referrer paths from page data', async () => {
  for (const path of ['/?name=Personal#t=123', '/s/private-id?date=123#Personal']) {
    const result = await track('https://sinceuntil.com' + path);
    assert.equal(result.scripts.length, 1);
    assert.equal(result.scripts[0].referrerPolicy, 'origin');
    const [command, id, config] = result.events[2];
    assert.equal(command, 'config');
    assert.equal(id, 'G-TESTONLY');
    assert.equal(config.page_title, 'Since Until');
    assert.equal(config.page_location, 'https://sinceuntil.com' + (path.startsWith('/s/') ? '/s/' : '/'));
    assert.equal(config.page_referrer, 'https://example.com/');
    assert.equal(config.allow_google_signals, false);
    assert.equal(config.allow_ad_personalization_signals, false);
    assert.equal(config.send_page_view, false);
    assert.equal(result.events[0][0], 'set');
    assert.equal(result.events[0][1].page_title, 'Since Until');
    assert.equal(result.events[3][0], 'event');
    assert.equal(result.events[3][1], 'page_view');
    assert.equal(result.events[3][2].page_title, 'Since Until');
    assert.doesNotMatch(JSON.stringify(result), /Personal|private-id|date=123/);
  }
});

test('local, preview, missing configuration and offline visits do not load Google', async () => {
  for (const url of ['http://127.0.0.1:8787/', 'https://preview.workers.dev/', 'http://sinceuntil.com/']) {
    const result = await track(url);
    assert.equal(result.requests, 0);
    assert.equal(result.scripts.length, 0);
  }
  for (const options of [{ id: '' }, { id: 'invalid' }, { offline: true }]) {
    const result = await track('https://sinceuntil.com/', options);
    assert.equal(result.scripts.length, 0);
  }
});

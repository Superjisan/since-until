import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('offline saved-clock responses stay separate by ID and errors are not cached', async () => {
  const handlers = {};
  const stored = new Map();
  let online = true;
  let status = 200;
  vm.runInNewContext(await readFile('sw.js', 'utf8'), {
    URL, Response,
    self: { location: { origin: 'https://sinceuntil.com' }, addEventListener: (name, fn) => { handlers[name] = fn; } },
    caches: {
      open: async () => ({ put: async (request, response) => { stored.set(request.url, response); } }),
      match: async (request) => stored.get(request.url)?.clone(),
    },
    fetch: async (request) => {
      if (!online) throw new Error('offline');
      return Response.json({ id: request.url.split('/').pop() }, { status });
    },
  });
  function load(id) {
    let response;
    handlers.fetch({ request: new Request(`https://sinceuntil.com/api/clocks/${id}`), respondWith: (value) => { response = value; } });
    return response;
  }
  await load('first');
  await load('second');
  status = 503;
  await load('failed');
  online = false;
  assert.deepEqual(await (await load('first')).json(), { id: 'first' });
  assert.deepEqual(await (await load('second')).json(), { id: 'second' });
  assert.equal((await load('failed')).type, 'error');
  assert.equal((await load('unvisited')).type, 'error');
});

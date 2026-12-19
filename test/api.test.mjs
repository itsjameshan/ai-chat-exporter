// The client must refuse any address that is not on the site the panel runs on.
//   node test/api.test.mjs
import assert from 'node:assert/strict';

globalThis.location = { href: 'https://claude.ai/chat/abc', origin: 'https://claude.ai' };
const { Client, OutsideSiteError } = await import('../src/api.js');

const sent = [];
const client = new Client({ fetchImpl: async (url) => { sent.push(url); return new Response('{}', { status: 200 }); } });

const allowed = ['/api/organizations', 'https://claude.ai/api/account', 'api/relative'];
const refused = [
  'https://example.com/file.png',
  '//example.com/file.png',
  'http://claude.ai/api/account',
  'https://claude.ai.example.com/x',
  'https://claude.ai@example.com/x',
  'https://files.claude.ai/x',
  'data:text/plain,hi',
  'http://[bad',
];

for (const url of allowed) await client.fetch(url);
assert.deepEqual(sent, allowed);

for (const url of refused) {
  await assert.rejects(() => client.fetch(url), OutsideSiteError, url);
}
assert.deepEqual(sent, allowed, 'a refused address must not reach fetch');

console.log(`api guard: ${allowed.length} allowed, ${refused.length} refused, none of the refused were sent`);

// A request that never answers is given up after the time limit and reported, not retried forever.
{
  const { Client: C, ApiError: E } = await import('../src/api.js');
  let calls = 0;
  const hang = new C({ timeoutMs: 50, fetchImpl: (u, init) => { calls++; return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')))); } });
  const t0 = Date.now();
  await assert.rejects(hang.json('/api/x'), (e) => e instanceof E && e.status === 0 && /no answer/.test(e.message));
  assert.equal(calls, 1, 'a stuck request is not retried');
  assert.ok(Date.now() - t0 < 2000);
  console.log('api timeout: a stuck request is given up');
}

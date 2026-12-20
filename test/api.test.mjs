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

// The page's own anthropic-client-* headers ride along on Claude Code requests; nothing else does.
{
  const { setSiteHeaders, codeHeaders, duetHeaders } = await import('../src/api.js');
  setSiteHeaders({ 'anthropic-client-capabilities': 'a_v1, b_v1', 'anthropic-client-platform': 'web_claude_ai', cookie: 'x', 'anthropic-client-app': 'other' });
  const h = codeHeaders('org1');
  assert.equal(h['anthropic-client-capabilities'], 'a_v1, b_v1');
  assert.equal(h['anthropic-client-platform'], 'web_claude_ai');
  assert.equal(h.cookie, undefined);
  assert.equal(h['anthropic-client-app'], undefined);
  assert.equal(h['anthropic-client-feature'], 'ccr', 'the exporter\'s own headers win');
  assert.equal(duetHeaders('org1')['anthropic-client-app'], 'com.anthropic.aibo.web');
  setSiteHeaders({});
  assert.equal(codeHeaders('org1')['anthropic-client-capabilities'], undefined);
  console.log('api: site client headers passed through');
}

// The request log keeps claude.ai's own API requests (address, status, headers) and leaves out
// sign-in details and other sites.   node test/recorder.test.mjs
import assert from 'node:assert/strict';

const listeners = [];
globalThis.location = { href: 'https://claude.ai/new', origin: 'https://claude.ai', pathname: '/new' };
globalThis.window = globalThis;
globalThis.addEventListener = (t, f) => { if (t === 'message') listeners.push(f); };
globalThis.removeEventListener = (t, f) => { const i = listeners.indexOf(f); if (i >= 0) listeners.splice(i, 1); };
globalThis.postMessage = (data) => setTimeout(() => { for (const f of [...listeners]) f({ source: globalThis, data }); }, 0);
globalThis.fetch = async () => new Response('{}', { status: 404 });
globalThis.XMLHttpRequest = class { open() {} setRequestHeader() {} send() {} addEventListener() {} };

const { installRecorder, readRequestLog, readSiteHeaders } = await import('../src/recorder.js');
installRecorder();
installRecorder(); // a second start does nothing
await fetch('/api/frame/artifacts?rel=all&org=o1', { headers: { 'anthropic-client-platform': 'web_claude_ai', Cookie: 'sessionKey=abc', 'x-csrf-token': 't' } });
await fetch('https://example.com/api/other');
await fetch('/images/logo.png');
const log = await readRequestLog();
assert.equal(log.requests.length, 1, 'only claude.ai API requests are kept');
const r = log.requests[0];
assert.equal(r.url, '/api/frame/artifacts?rel=all&org=o1');
assert.equal(r.status, 404);
assert.equal(r.headers['anthropic-client-platform'], 'web_claude_ai');
assert.equal(r.headers.cookie, '(left out)');
assert.equal(r.headers['x-csrf-token'], '(left out)');
assert.ok(!JSON.stringify(log).includes('sessionKey=abc'), 'sign-in values never reach the log');
// claude.ai's own client headers on /v1/code/ requests are remembered for the export; others are not.
assert.deepEqual(await readSiteHeaders(), {}, 'nothing seen yet');
await fetch('/api/organizations', { headers: { 'anthropic-client-capabilities': 'not_code_v1' } });
assert.deepEqual(await readSiteHeaders(), {}, 'only /v1/code/ requests count');
await fetch('/v1/code/channels/chan_1/client/presence', { method: 'POST', headers: { 'anthropic-client-capabilities': 'voice_words_wait_v1, x_v1', 'anthropic-client-platform': 'web_claude_ai', 'anthropic-client-app': 'com.anthropic.aibo.web', Cookie: 'sessionKey=abc' } });
const site = await readSiteHeaders();
assert.equal(site['anthropic-client-capabilities'], 'voice_words_wait_v1, x_v1');
assert.equal(site['anthropic-client-platform'], 'web_claude_ai');
assert.equal(site['anthropic-client-app'], undefined, 'the app name is not copied (Duet requests set their own)');
assert.equal(site.cookie, undefined);
console.log('recorder: request log keeps addresses, statuses and safe headers; remembers the page\'s client headers');

// A project chat's timeline: voice-call rows (which claude.ai returns only with its page's client
// headers), pagination, and pages that fail part way. An export that comes out short must say so.
//   node test/timeline.test.mjs
import assert from 'node:assert/strict';

globalThis.location = { href: 'https://claude.ai/code', origin: 'https://claude.ai' };
const { Client, setSiteHeaders } = await import('../src/api.js');
const { scanAccount } = await import('../src/scan.js');
const { defaultSelection } = await import('../src/selection.js');
const { Exporter } = await import('../src/export.js');

const ORG = 'org-1';
const CHAN = 'chan_01TESTtestTESTtest';
const ok = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
const nf = () => new Response('not found', { status: 404 });
const row = (id, t, extra = {}) => ({ id, body: `text ${id}`, created_at: `2026-12-18T${t}Z`, ...extra });
const VOICE = [
  row('cmsg_v1', '15:54:16', { body: 'We get it done.', voice_call_line_id: 'vcl_1', writer: 'owner_forward' }),
  row('cmsg_v2', '15:54:17', { body: 'Mostly, yes.', voice_call_line_id: 'vcl_1', writer: 'owner_hub_reply', author_session_id: 'cse_root000000000000000' }),
];

// mode decides how the timeline answers: pages of rows, a failing page, a repeated cursor...
async function run(mode, { siteHeaders = { 'anthropic-client-capabilities': 'voice_words_wait_v1' } } = {}) {
  const calls = [];
  async function fakeFetch(input, init = {}) {
    const url = new URL(input, location.href);
    const p = url.pathname, q = url.searchParams;
    const h = new Headers(init.headers || {});
    if (p.endsWith('/timeline')) calls.push({ cursor: q.get('cursor'), caps: h.get('anthropic-client-capabilities') });
    if (p === '/api/account') return ok({ uuid: 'u1', email_address: 'dana@example.com' });
    if (p === '/api/organizations') return ok([{ uuid: ORG, name: 'Personal', capabilities: ['chat'] }]);
    if (p === '/v1/code/sessions') return ok({ data: [] });
    if (p === '/v1/code/channels') return ok({ data: [{ id: CHAN, name: 'Voice project' }] });
    if (p === `/v1/code/channels/${CHAN}`) return ok({ channel: { id: CHAN, name: 'Voice project' } });
    if (p === `/v1/code/channels/${CHAN}/timeline`) return mode(q.get('cursor'), !!h.get('anthropic-client-capabilities'), q);
    return nf();
  }
  const client = new Client({ fetchImpl: fakeFetch });
  setSiteHeaders({});
  const scan = await scanAccount(client);
  calls.length = 0; // only the export's own requests count below
  setSiteHeaders(siteHeaders);
  const files = new Map();
  const zip = { sink: { seekable: false }, size: 0, count: 0, add: async (name, data) => { files.set(name, data); return name; } };
  const manifest = await new Exporter({ client, scan, selection: defaultSelection(scan), zip }).run();
  setSiteHeaders({});
  const chat = [...files.entries()].find(([n]) => n.endsWith('/project-chat.md'))?.[1] || '';
  return { manifest, chat, calls, files };
}
const failedText = (m) => JSON.stringify(m.failed);
const skippedText = (m) => JSON.stringify(m.not_available);

// 1. Voice rows come back only with the page's client headers; with them they are in project-chat.md.
const voiceOnlyWithHeaders = (cursor, caps) => ok({ data: [row('cmsg_1', '15:40:00'), ...(caps ? VOICE : [])] });
{
  const { manifest, chat, calls } = await run(voiceOnlyWithHeaders);
  assert.ok(calls.every((c) => c.caps === 'voice_words_wait_v1'), 'every timeline request carries the page\'s capabilities');
  assert.match(chat, /## You  ·  2026-12-18 15:54 UTC  ·  voice call\n\nWe get it done\./);
  assert.match(chat, /## Claude  ·  2026-12-18 15:54 UTC  ·  voice call\n\nMostly, yes\./);
  assert.deepEqual(manifest.failed, []);
  assert.ok(manifest.site_headers_sent.includes('anthropic-client-capabilities'), 'the manifest says the headers were sent');
  assert.ok(!skippedText(manifest).includes('Voice-call'), 'no warning when the headers were sent');
}
// 2. Without the headers the voice rows are missing, and the manifest says why (not silent).
{
  const { manifest, chat } = await run(voiceOnlyWithHeaders, { siteHeaders: {} });
  assert.doesNotMatch(chat, /We get it done/);
  assert.match(skippedText(manifest), /Voice-call messages in project chats/, 'a missing-headers export is flagged in not_available');
  assert.deepEqual(manifest.site_headers_sent, []);
}
// 3. Voice rows on a later page are kept, and pages are followed to the end.
{
  const { manifest, chat, calls } = await run((cursor) => cursor === 'p2' ? ok({ data: [row('cmsg_0', '15:00:00'), ...VOICE] }) : ok({ data: [row('cmsg_1', '16:00:00')], next_cursor: 'p2' }));
  assert.match(chat, /We get it done\./);
  assert.match(chat, /text cmsg_0/);
  assert.ok(calls.some((c) => c.cursor === 'p2'));
  assert.deepEqual(manifest.failed, []);
}
// 4. A later page that fails: what came is kept, and the export reports the gap.
{
  const { manifest, chat } = await run((cursor) => cursor === 'p2' ? nf() : ok({ data: [row('cmsg_1', '16:00:00')], next_cursor: 'p2' }));
  assert.match(chat, /text cmsg_1/);
  assert.match(failedText(manifest), /timeline \(stopped after 1 pages; older messages are missing\)/);
}
// 5. A cursor that repeats would loop forever; it stops and is reported.
{
  const { manifest } = await run((cursor) => ok({ data: [row(`cmsg_${cursor || 'a'}`, '16:00:00')], next_cursor: 'same' }));
  assert.match(failedText(manifest), /repeated a page cursor/);
}
// 6. A timeline claude.ai declines (4xx on the first page) is listed as not available, not dropped.
{
  const { manifest, chat } = await run(() => nf());
  assert.equal(chat, '');
  assert.match(skippedText(manifest), /Project chat: Voice project/);
  assert.ok(!skippedText(manifest).includes('Voice-call'), 'no voice warning when there was no timeline at all');
}
console.log('timeline: voice rows with headers, flagged without; later pages kept; failed, repeated and declined pages reported');

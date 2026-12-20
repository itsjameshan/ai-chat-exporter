// Failures that could leave data out without a word: errors during the scan, and later pages that fail
// (network errors included) in project timelines and Claude Duet's lists and threads. Each must keep
// what came and say what is missing, in manifest.json and index.md.
//   node test/gaps.test.mjs
import assert from 'node:assert/strict';

globalThis.location = { href: 'https://claude.ai/code', origin: 'https://claude.ai' };
const { Client } = await import('../src/api.js');
const { scanAccount } = await import('../src/scan.js');
const { defaultSelection } = await import('../src/selection.js');
const { Exporter } = await import('../src/export.js');

const ORG = 'org-1';
const CHAN = 'chan_01PROJprojPROJproj';
const HOME = 'chan_01HOMEhomeHOMEhome';
const DUET = 'chan_01DUETduetDUETduet';
const ok = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
const nf = () => new Response('not found', { status: 404 });
const down = () => new Response('unavailable', { status: 503 });
const netErr = () => { throw new TypeError('Failed to fetch'); };
const row = (id, extra = {}) => ({ id, body: `text ${id}`, created_at: '2026-12-18T10:00:00Z', ...extra });

// over(p, q, h, phase) may answer a request first; anything it leaves goes to a small healthy account:
// one listed project (CHAN), one session naming an unlisted project (HOME), and no Duet unless asked.
async function run(over = () => null, { duet = false } = {}) {
  let phase = 'scan';
  async function fakeFetch(input, init = {}) {
    const url = new URL(input, location.href);
    const p = url.pathname, q = url.searchParams;
    const h = new Headers(init.headers || {});
    const got = await over(p, q, h, phase);
    if (got) return got;
    if (p === '/api/account') return ok({ uuid: 'u1', email_address: 'dana@example.com' });
    if (p === '/api/organizations') return ok([{ uuid: ORG, name: 'Personal', capabilities: ['chat'] }]);
    if (p === '/v1/code/sessions') return ok({ data: q.get('cursor') ? [] : [{ id: 'cse_homeroot0000000000001', title: 'Home chat', created_for_hearth_channel_id: HOME }] });
    if (p === '/v1/code/channels') return ok({ data: [{ id: CHAN, name: 'Main project' }] });
    if (p === `/v1/code/channels/${CHAN}`) return ok({ channel: { id: CHAN, name: 'Main project' } });
    if (p === `/v1/code/channels/${HOME}`) return ok({ channel: { id: HOME, name: 'Claude' } });
    if (/^\/v1\/code\/channels\/[^/]+\/timeline$/.test(p)) return ok({ data: [row('cmsg_1')] });
    if (duet && p === '/v1/code/aibo/project' && !q.get('channel_id')) return ok({ project: { channel_id: DUET } });
    if (duet && p === `/v1/code/channels/${DUET}`) return ok({ channel: { id: DUET, name: 'Duet' } });
    if (duet && p === '/v1/code/aibo/project') return ok({ project: { channel_id: DUET } });
    if (duet && p === `/v1/code/aibo/channels/${DUET}/files/list`) return ok({ entries: [] });
    if (/^\/v1\/code\/sessions\/[^/]+\/events$/.test(p)) return ok({ data: [] });
    if (p.startsWith('/v1/sessions/')) return ok({ session_status: 'idle' });
    return nf();
  }
  const client = new Client({ fetchImpl: fakeFetch });
  // One try per request: the retries' back-off would only make these tests slow, and a request that
  // fails every retry ends the same way.
  client.fetch = (u, i) => Client.prototype.fetch.call(client, u, i, { tries: 1 });
  const scan = await scanAccount(client);
  phase = 'export';
  const files = new Map();
  const zip = { sink: { seekable: false }, size: 0, count: 0, add: async (name, data) => { files.set(name, data); return name; } };
  const manifest = await new Exporter({ client, scan, selection: defaultSelection(scan), zip }).run();
  const org = manifest.organizations[0];
  const file = (re) => [...files.entries()].find(([n]) => re.test(n))?.[1];
  return { manifest, warnings: org.scan_warnings, failed: JSON.stringify(manifest.failed), index: file(/(^|\/)index\.md$/) || '', file, files };
}

// 0. A healthy account: no warnings, nothing failed.
{
  const r = await run();
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.manifest.failed, []);
  assert.doesNotMatch(r.index, /Scan warnings/);
}
// 1. The unlisted home project cannot be read (server error): it is missing, and the export says so.
{
  const r = await run((p) => (p === `/v1/code/channels/${HOME}` ? down() : null));
  assert.ok(r.warnings.some((w) => w.includes(HOME) && /not in this export/.test(w)), JSON.stringify(r.warnings));
  assert.match(r.index, /## Scan warnings[\s\S]*chan_01HOMEhomeHOMEhome/);
}
// 1b. The same with a network error.
{
  const r = await run((p) => (p === `/v1/code/channels/${HOME}` ? netErr() : null));
  assert.ok(r.warnings.some((w) => w.includes(HOME) && /Failed to fetch/.test(w)), JSON.stringify(r.warnings));
}
// 1c. A project claude.ai declines (404, gone) is not a warning.
{
  const r = await run((p) => (p === `/v1/code/channels/${HOME}` ? nf() : null));
  assert.ok(!r.warnings.some((w) => w.includes(HOME)), JSON.stringify(r.warnings));
}
// 2. The scan's page 2 of a timeline fails once; the export reads it again and gets it.
{
  const r = await run((p, q, h, phase) => {
    if (p !== `/v1/code/channels/${CHAN}/timeline`) return null;
    if (!q.get('cursor')) return ok({ data: [row('cmsg_2')], next_cursor: 'p2' });
    return phase === 'scan' ? down() : ok({ data: [row('cmsg_1', { body: 'from page two' })] });
  });
  assert.ok(r.warnings.some((w) => /Main project.*only 1 page/.test(w)), JSON.stringify(r.warnings));
  assert.deepEqual(r.manifest.failed, []);
  assert.match(r.file(/Main project.*project-chat\.md$/) || '', /from page two/);
}
// 3. A timeline with no end: the scan stops at 50 pages and the export at 500, and both say so.
{
  const r = await run((p, q) => (p === `/v1/code/channels/${CHAN}/timeline` ? ok({ data: [row(`cmsg_${q.get('cursor') || 0}`)], next_cursor: `c${Number(String(q.get('cursor') || 'c0').slice(1)) + 1}` }) : null));
  assert.ok(r.warnings.some((w) => /50-page limit/.test(w)));
  assert.match(r.failed, /500-page limit; older messages are missing/);
}
// 4. The first page of a project's timeline fails with a network error during the export.
{
  const r = await run((p, q, h, phase) => (phase === 'export' && p === `/v1/code/channels/${CHAN}/timeline` ? netErr() : null));
  assert.match(r.failed, /Project: Main project[^}]*timeline\.json[^}]*Failed to fetch/);
}
// 5. A thread's session named only by the timeline cannot be read (server error).
{
  const r = await run((p) => {
    if (p === `/v1/code/channels/${CHAN}/timeline`) return ok({ data: [row('cmsg_t', { bound_session_id: 'session_threadonly0000000001' })] });
    if (p === '/v1/code/sessions/session_threadonly0000000001') return down();
    return null;
  });
  assert.ok(r.warnings.some((w) => /thread session_threadonly0000000001 .*not in this export/.test(w)), JSON.stringify(r.warnings));
}
// 6. Claude Duet: later pages of its timeline with replies and its tasks are followed and merged.
const duetOver = (fail) => (p, q, h, phase) => {
  if (p === `/v1/code/channels/${DUET}/timeline` && q.get('include_replies')) {
    if (!q.get('cursor')) return ok({ data: [row('cmsg_d1', { reply_count: 1 })], next_cursor: 'r2' });
    return fail === 'replies' ? netErr() : ok({ data: [row('cmsg_d2', { reply_count: 1, body: 'second page root' })] });
  }
  if (p === `/v1/code/aibo/channels/${DUET}/tasks`) return q.get('cursor') ? ok({ tasks: [{ id: 'task_2' }] }) : ok({ tasks: [{ id: 'task_1' }], next_cursor: 't2' });
  if (p === `/v1/code/channels/${DUET}/threads/cmsg_d1`) {
    if (fail === 'thread-first') return down();
    if (!q.get('cursor')) return ok({ data: [row('cmsg_r1', { body: 'first reply' })], next_cursor: 'tp2' });
    return fail === 'thread-later' ? netErr() : ok({ data: [row('cmsg_r2', { body: 'later reply' })] });
  }
  if (p === `/v1/code/channels/${DUET}/threads/cmsg_d2`) return ok({ data: [row('cmsg_r3', { body: 'reply on page-two thread' })] });
  return null;
};
{
  const r = await run(duetOver(null), { duet: true });
  assert.deepEqual(r.manifest.failed, []);
  const wr = JSON.parse(r.file(/Duet[^/]*\/duet\/timeline-with-replies\.json$/));
  assert.deepEqual(wr.data.map((x) => x.id), ['cmsg_d1', 'cmsg_d2']);
  assert.equal(wr.pages, 2);
  assert.deepEqual(JSON.parse(r.file(/Duet[^/]*\/duet\/tasks\.json$/)).tasks.map((x) => x.id), ['task_1', 'task_2']);
  assert.match(r.file(/Duet[^/]*\/duet\/threads\/cmsg_d2\.md$/) || '', /reply on page-two thread/, 'a thread found only on page 2 is exported');
  assert.match(r.file(/Duet[^/]*\/duet\/threads\/cmsg_d1\.md$/), /later reply/);
}
// 6b. Page 2 of the timeline with replies fails: page 1 is kept and the gap is reported.
{
  const r = await run(duetOver('replies'), { duet: true });
  assert.match(r.failed, /duet\/timeline-with-replies\.json \(stopped after 1 pages; later items are missing\)/);
  assert.ok(r.file(/Duet[^/]*\/duet\/threads\/cmsg_d1\.md$/));
}
// 6c. A thread's later page fails (network): its first page is kept and the gap is reported.
{
  const r = await run(duetOver('thread-later'), { duet: true });
  assert.match(r.file(/Duet[^/]*\/duet\/threads\/cmsg_d1\.md$/), /first reply/);
  assert.match(r.failed, /duet\/threads\/cmsg_d1 \(stopped after 1 pages\)/);
}
// 6d. A thread's first page fails (server error): reported, the other thread still exported.
{
  const r = await run(duetOver('thread-first'), { duet: true });
  assert.equal(r.file(/Duet[^/]*\/duet\/threads\/cmsg_d1\.md$/), undefined);
  assert.match(r.failed, /duet\/threads\/cmsg_d1"/);
  assert.ok(r.file(/Duet[^/]*\/duet\/threads\/cmsg_d2\.md$/));
}
console.log('gaps: scan errors reported (server, network, page limits, unreadable threads); Duet pages followed, later-page and thread failures reported');

// Claude Duet (claude.ai/duet): its projects are found from Duet's home answer and exported with
// their Duet parts (tasks, files, thread messages, routines), plus Duet's account-wide lists.
//   node test/duet.test.mjs
import assert from 'node:assert/strict';

globalThis.location = { href: 'https://claude.ai/duet', origin: 'https://claude.ai' };
const { Client } = await import('../src/api.js');
const { scanAccount } = await import('../src/scan.js');
const { defaultSelection } = await import('../src/selection.js');
const { Exporter } = await import('../src/export.js');

const ORG = 'org-1';
const DUET = 'chan_01DUETduetDUETduet';
const ROOM = 'chan_01ROOMroomROOMroom';
const seen = [];
const ok = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
const nf = () => new Response('not found', { status: 404 });
async function fakeFetch(input, init = {}) {
  const url = new URL(input, location.href);
  const p = url.pathname, q = url.searchParams;
  const h = new Headers(init.headers || {});
  seen.push({ url: p + url.search, method: init.method || 'GET', app: h.get('anthropic-client-app'), body: init.body });
  if (p === '/api/account') return ok({ uuid: 'u1', email_address: 'dana@example.com' });
  if (p === '/api/organizations') return ok([{ uuid: ORG, name: 'Personal', capabilities: ['chat'] }]);
  if (p === '/v1/code/sessions') return ok({ data: [] });
  if (p === '/v1/code/channels') return ok({ data: h.get('anthropic-client-app') === 'com.anthropic.aibo.web' ? [{ id: ROOM, name: 'Trip room' }] : [] });
  if (p === `/v1/code/channels/${ROOM}`) return h.get('anthropic-client-app') ? ok({ channel: { id: ROOM, name: 'Trip room' } }) : nf();
  if (p === '/v1/code/aibo/project' && !q.get('channel_id')) return h.get('anthropic-client-app') === 'com.anthropic.aibo.web' ? ok({ project: { channel_id: DUET, name: 'Duet' } }) : nf();
  if (p === '/v1/code/aibo/project' && q.get('channel_id') === DUET && q.get('include_replies')) return ok({ project: { channel_id: DUET, timeline: [] } });
  if (p === `/v1/code/channels/${DUET}`) return ok({ channel: { id: DUET, name: 'Duet', channel_session_id: 'session_duetroot000000000' } });
  if (p === `/v1/code/channels/${DUET}/timeline`) {
    // A second page names a thread's session that the first page does not.
    if (q.get('cursor') === 'p2') return ok({ data: [{ id: 'cmsg_t0', body: 'Earlier', bound_sessions: [{ session_id: 'session_page2only000000001' }], created_at: '2026-12-18T01:00:00Z' }] });
    if (q.get('cursor')) return ok({ data: [] });
    return ok({ data: [{ id: 'cmsg_t1', body: 'Plan the trip', reply_count: 2, created_at: '2026-12-19T01:00:00Z' }], next_cursor: 'p2' });
  }
  if (p === `/v1/code/channels/${DUET}/threads/cmsg_t1` && q.get('cursor') === 'tp2') return ok({ data: [{ id: 'cmsg_r4', body: 'Paid for the tickets', created_at: '2026-12-19T03:00:00Z' }] });
  if (p === `/v1/code/channels/${DUET}/threads/cmsg_t1`) return ok({ next_cursor: 'tp2', data: [
    { id: 'cmsg_r1', body: 'Booked the train', author_session_id: 'session_x', created_at: '2026-12-19T02:00:00Z' },
    // Sessions that only a thread's replies name: one of this project, one of another project.
    { id: 'cmsg_r2', body: 'Done', author_session_id: 'session_threadonly0000000001', created_at: '2026-12-19T02:01:00Z' },
    { id: 'cmsg_r3', body: 'See the other project', author_session_id: 'session_otherproject00000001', created_at: '2026-12-19T02:02:00Z' },
  ] });
  if (p === '/v1/code/sessions/session_threadonly0000000001') return ok({ response_shape: { id: 'cse_threadonly0000000001', title: 'Train booking', created_for_hearth_channel_id: DUET } });
  if (p === '/v1/code/sessions/session_otherproject00000001') return ok({ response_shape: { id: 'cse_otherproject00000001', title: 'Elsewhere', created_for_hearth_channel_id: 'chan_01OTHERotherOTHER' } });
  if (p === '/v1/code/sessions/session_page2only000000001') return ok({ response_shape: { id: 'cse_page2only000000001', title: 'Earlier thread', created_for_hearth_channel_id: DUET } });
  if (p === `/v1/code/aibo/channels/${DUET}/tasks`) return ok({ data: [{ id: 'task_1', title: 'Book train' }] });
  if (p === `/v1/code/aibo/channels/${DUET}/files/list`) return ok({ entries: JSON.parse(init.body || '{}').path ? [{ path: 'notes/a.md', size: 3 }] : [{ path: 'notes', is_directory: true }] });
  if (p === '/v1/code/aibo/other-sessions:list') return ok({ data: [{ id: 'cse_other' }] });
  if (p === '/v1/code/aibo/other-work-settings:get') return ok({ enabled: true });
  if (p === '/v1/code/aibo/browser-windows:list') return nf();
  if (p === '/v1/code/channel-groups') return ok({ data: [] });
  if (p === '/v1/code/triggers' && q.get('persistent_session_id') === 'cse_duetroot000000000') return ok({ data: [{ id: 'trig_d', name: 'Morning check' }] });
  if (/^\/v1\/code\/sessions\/[^/]+\/events$/.test(p)) return ok({ data: [] });
  if (p.startsWith('/v1/sessions/')) return ok({ session_status: 'idle' });
  if (/^\/v1\/code\/sessions\/[^/]+\/events$/.test(p)) return ok({ data: [] });
  if (p.startsWith('/v1/sessions/')) return ok({ session_status: 'idle' });
  if (p === '/v1/code/sessions/session_duetroot000000000') return ok({ id: 'cse_duetroot000000000', title: 'Duet chat' });
  return nf();
}

const client = new Client({ fetchImpl: fakeFetch });
const scan = await scanAccount(client);
const org = scan.orgs[0];
assert.ok(org.duet, 'Duet home answer is read');
assert.ok(org.duetChannels.has(DUET));
assert.ok(org.channels.some((c) => c.id === DUET), 'a Duet project the project list leaves out is found from Duet');
assert.equal(org.channels.find((c) => c.id === ROOM)?.name, 'Trip room', 'a Duet room listed only when asked as Duet is found');

const sel = defaultSelection(scan);
assert.equal(sel.orgs[ORG].duet, true);
const files = new Map();
const zip = { sink: { seekable: false }, size: 0, count: 0, add: async (name, data) => { files.set(name, data); return name; } };
const manifest = await new Exporter({ client, scan, selection: sel, zip }).run();
assert.deepEqual(manifest.failed, []);
const names = [...files.keys()];
const base = names.find((n) => n.endsWith('/duet/tasks.json'))?.replace(/\/duet\/tasks\.json$/, '');
assert.ok(base, 'the Duet project has a duet folder');
for (const n of ['duet-project.json', 'tasks.json', 'files.json', 'timeline-with-replies.json', 'threads/cmsg_t1.json', 'threads/cmsg_t1.md', 'routines.json']) assert.ok(names.includes(`${base}/duet/${n}`), n);
assert.match(files.get(`${base}/duet/threads/cmsg_t1.md`), /Booked the train/);
assert.match(files.get(`${base}/duet/threads/cmsg_t1.md`), /Plan the trip/);
assert.match(files.get(`${base}/duet/threads/cmsg_t1.md`), /Paid for the tickets/, 'a long thread\'s second page is kept');
assert.equal(JSON.parse(files.get(`${base}/duet/files.json`)).entries.length, 2, 'Duet files are listed folder by folder');
for (const n of ['duet-home.json', 'rooms.json', 'other-sessions.json', 'other-work-settings.json']) assert.ok(names.includes(`Personal/duet/${n}`), n);
assert.ok(manifest.not_available.some((x) => x.item === 'Claude Duet: browser-windows.json'), 'a Duet list claude.ai declined is recorded');
assert.ok(seen.filter((r) => r.url.startsWith('/v1/code/aibo/')).every((r) => r.app === 'com.anthropic.aibo.web'), 'Duet requests name the Duet app');
assert.ok(names.some((n) => n.includes('Trip room')), 'the Duet room is exported');
assert.ok(names.some((n) => /\/threads\/[^/]*Train booking[^/]*\/events\.jsonl$/.test(n)), 'a session named only in a thread\'s replies is exported as a thread');
assert.ok(names.some((n) => /\/threads\/[^/]*Earlier thread[^/]*\/events\.jsonl$/.test(n)), 'a session named only on a later timeline page is exported');
assert.ok(!names.some((n) => n.includes('Elsewhere')), 'another project\'s session mentioned in a reply is left to that project');
console.log(`duet: ${names.filter((n) => n.includes('/duet/')).length} Duet entries`);

// Club v2: terms, divisions & chat, friends, event join QR, volunteer task check-in, approvals, passport.
// Run: node v2.js   (in-memory database + the real routes; no install needed)
const { loadApp, openAs } = require('./harness');
process.env.SESSION_SECRET = 'test-secret';
let pass = 0, fail = 0;
const t = (n, c, d) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : (d === undefined ? '' : JSON.stringify(d).slice(0, 400))); };
const U = (id, role, sector = null, name = role + id) => ({ id, name, email: name.replace(/\W/g, '').toLowerCase() + '@x.com', role, sector, password_hash: 'x', promotion_requested: 0, created_at: `2026-01-0${id}T00:00:00Z` });
const USERS = [U(1, 'admin', null, 'Ann Admin'), U(2, 'pres', null, 'Pat President'), U(3, 'lead', 'Events', 'Lee Lead'), U(4, 'member', 'Events', 'Mia Member'),
  U(5, 'member', 'Creative', 'Max Member'), U(6, 'volunteer', null, 'Vic Volunteer'), U(7, 'lead', 'Creative', 'Cat Creative')];
const TERM = { id: 1, label: '2026–2027', starts_on: '2026-09-01', ends_on: '2027-08-31', is_current: true, archived: false };
const DIVS = [['Creative', 'Art & Design', 1], ['Events', 'Events & Operations', 2], ['Finance', 'Finance & Marketing', 3], ['Community', 'Community & Partnership', 4]]
  .map(([key, name, sort]) => ({ key, name, name_mn: name, blurb: '', sort }));
// a migrated database (007 applied, backfilled like the SQL does)
function world({ migrated = true } = {}) {
  const T = { users: USERS.map(u => ({ ...u })), events: [], signups: [], hour_logs: [] };
  if (migrated) {
    T.academic_terms = [{ ...TERM }]; T.divisions = DIVS.map(d => ({ ...d }));
    T.division_members = T.users.filter(u => u.sector && ['lead', 'member', 'pres'].includes(u.role))
      .map((u, i) => ({ id: i + 1, division_key: u.sector, user_id: u.id, term_id: 1, role: u.role === 'lead' ? 'lead' : 'member', joined_at: '2026-09-02T00:00:00Z' }));
  }
  const a = loadApp(T);
  if (!migrated) for (const k of ['academic_terms', 'divisions', 'division_members', 'division_messages', 'division_reads', 'friendships', 'volunteer_tasks', 'task_checkins']) delete T[k];
  return { ...a, T, app: { call: a.call } };
}
const row = (T, id) => T.users.find(u => u.id === id);

(async () => {
  let r;
  /* ================= T1: schema guard ================= */
  {
    const { call, T, app } = world({ migrated: false });
    r = await call('GET', '/api/bootstrap', { user: row(T, 4) });
    t('no migration: the app still loads; v2 reported off', r.code === 200 && r.json.features.v2 === false, r.json && r.json.features);
    r = await call('GET', '/api/v2/status', { user: row(T, 4) });
    t('no migration: v2 routes say which file to run (503)', r.code === 503 && /007_club_v2\.sql/.test(r.json.error), r.json);
    const mia = await openAs(app, T, row(T, 4));
    t('no migration: member screens render', /My impact|of 30 h goal/.test(mia.text()));
  }
  {
    const { call, T } = world();
    r = await call('GET', '/api/bootstrap', { user: row(T, 4) });
    t('migrated: v2 on, current term and divisions in bootstrap', r.code === 200 && r.json.features.v2 === true && r.json.term && r.json.term.label === '2026–2027' &&
      r.json.divisions.length === 4 && r.json.divisions[0].name === 'Art & Design' && r.json.myDivisions.join() === 'Events', r.json && { f: r.json.features, term: r.json.term, my: r.json.myDivisions });
    r = await call('GET', '/api/v2/status', { user: row(T, 4) });
    t('migrated: status ok', r.code === 200 && r.json.ok === true, r.json);
    t('status needs a login', (await call('GET', '/api/v2/status', {})).code === 401);
  }

  /* ================= T3: phone shell ================= */
  {
    const { T, app } = world();
    const bb = b => { const m = /<nav class="bottombar"[\s\S]*?<\/nav>/.exec(b.app()); return m ? [...m[0].matchAll(/<button class="bb[^"]*" data-act="(\w+)"(?: data-t="(\w+)")?[^>]*>[\s\S]*?<span>([^<]+)<\/span>/g)].map(x => `${x[3]}:${x[2] || x[1]}`) : []; };
    const mia = await openAs(app, T, row(T, 4));
    t('bottom bar (member): Home, Divisions, Scan, Events, Passport go to real pages', bb(mia).join() === 'Home:home,Divisions:div,Scan:scan,Events:events,Passport:cert', bb(mia));
    const pat = await openAs(app, T, row(T, 2)); await pat.go('pres', 'center');
    t('bottom bar (President): groups without pages open All pages instead', bb(pat).join() === 'Home:center,Divisions:div,Scan:scan,Events:props,Passport:pages', bb(pat));
    await pat.act('pages');
    const listed = [...pat.modal().matchAll(/data-act="tab" data-t="(\w+)"/g)].map(m => m[1]);
    t('All pages sheet lists every page of the view, grouped', /All pages/.test(pat.modal()) && listed.length === 12 && /navhead">Roster &amp; Approvals/.test(pat.modal()), listed);
    await pat.act('tab', { t: 'audit' });
    t('choosing a page closes the sheet and opens it', pat.modal() === '' && pat.X.S.tab.pres === 'audit');
    t('the shell keeps the sidebar nav for wide screens', /<nav class="tabs" role="tablist">/.test(pat.app()) && /class="pagesbtn" data-act="pages"/.test(pat.app()));
  }

  /* ================= T4: division hubs ================= */
  {
    const { call, T } = world();
    T.events.push({ id: 1, title: 'Drive', sector: 'Events', hours: 2, capacity: 9, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 });
    T.hour_logs.push({ id: 1, user_id: 4, event_id: 1, hours: 2, day: 1, status: 'approved', term_id: 1 }, { id: 2, user_id: 4, event_id: 1, hours: 5, day: 2, status: 'approved', term_id: 99 });
    r = await call('GET', '/api/divisions', { user: row(T, 4) });
    const ev = r.json.divisions.find(d => d.key === 'Events');
    t('hubs: four divisions with leads, members, this term\'s hours and my place', r.code === 200 && r.json.divisions.length === 4 && ev.leads.map(l => l.name).join() === 'Lee Lead' &&
      ev.members.length === 2 && ev.hours === 2 && ev.mine === 'member' && ev.canManage === false && r.json.divisions[0].name === 'Art & Design', ev);
    t('join: a member joins another division; twice is 409', (await call('POST', '/api/divisions/Creative/join', { user: row(T, 4) })).code === 201 && (await call('POST', '/api/divisions/Creative/join', { user: row(T, 4) })).code === 409 &&
      T.division_members.some(m => m.user_id === 4 && m.division_key === 'Creative' && m.term_id === 1));
    t('join: volunteers and admins cannot; unknown division 404', (await call('POST', '/api/divisions/Events/join', { user: row(T, 6) })).code === 403 && (await call('POST', '/api/divisions/Events/join', { user: row(T, 1) })).code === 403 &&
      (await call('POST', '/api/divisions/Sports/join', { user: row(T, 4) })).code === 404);
    t('leave: a member leaves; a lead cannot', (await call('POST', '/api/divisions/Creative/leave', { user: row(T, 4) })).code === 200 && (await call('POST', '/api/divisions/Events/leave', { user: row(T, 3) })).code === 409);
    t('assign: the division lead adds a member; another lead cannot', (await call('POST', '/api/divisions/Events/members', { user: row(T, 3), body: { action: 'add', userId: 5 } })).code === 200 &&
      (await call('POST', '/api/divisions/Events/members', { user: row(T, 7), body: { action: 'remove', userId: 5 } })).code === 403);
    t('assign: only a President makes a lead (audited)', (await call('POST', '/api/divisions/Events/members', { user: row(T, 3), body: { action: 'lead', userId: 5 } })).code === 403 &&
      (await call('POST', '/api/divisions/Events/members', { user: row(T, 2), body: { action: 'lead', userId: 5 } })).code === 200 && T.division_members.find(m => m.user_id === 5 && m.division_key === 'Events').role === 'lead' &&
      T.audit_logs.some(a => a.action === 'division.lead'));
    T.academic_terms[0].archived = true;
    t('archived term is read-only', (await call('POST', '/api/divisions/Finance/join', { user: row(T, 4) })).code === 409);
  }

  /* T4 screens */
  {
    const { T, app } = world();
    const mia = await openAs(app, T, row(T, 4)); await mia.go('member', 'div');
    t('divisions page: hubs listed, my division open, join button on others', /Art &amp; Design/.test(mia.app()) && /class="divitem on" data-act="divsel" data-k="Events"/.test(mia.app()) && /Led by Lee Lead/.test(mia.text()));
    await mia.act('divsel', { k: 'Creative' });
    t('another division offers Join', /data-act="divjoin" data-k="Creative">Join Art &amp; Design/.test(mia.app()));
    await mia.act('divjoin', { k: 'Creative' });
    t('joining shows "Joined Art & Design" and the hub updates', /Joined Art & Design/.test(mia.toast()) && T.division_members.some(m => m.user_id === 4 && m.division_key === 'Creative') && /data-act="divleave" data-k="Creative"/.test(mia.app()), mia.toast());
    const lee = await openAs(app, T, row(T, 3)); await lee.go('lead', 'div');
    t('a lead sees member controls and an Add box for their division', /data-act="divmem" data-k="Events" data-u="4" data-a="remove"/.test(lee.app()) && /id="divAdd"/.test(lee.app()) && !/data-a="lead"/.test(lee.app()));
  }

  /* ================= T5: division chat ================= */
  {
    const { call, T } = world();
    const div = require('./divisions');
    const heard = []; const client = { write: s => heard.push(s) };
    div.hub.add('Events', client);
    const post = (u, body, key = 'Events') => call('POST', `/api/divisions/${key}/messages`, { user: row(T, u), body: { body } });
    t('chat: outsiders cannot read or post; volunteers neither', (await call('GET', '/api/divisions/Events/messages', { user: row(T, 5) })).code === 403 && (await post(5, 'hi')).code === 403 && (await post(6, 'hi')).code === 403);
    t('chat: empty or 1001-char messages refused', (await post(4, '   ')).code === 400 && (await post(4, 'x'.repeat(1001))).code === 400);
    r = await post(4, 'Stage crew meets at 3 pm');
    t('chat: a member posts; it is saved and pushed live to everyone watching', r.code === 201 && T.division_messages.length === 1 && heard.some(s => /event: message/.test(s) && /Stage crew meets at 3 pm/.test(s) && /"badge":"Member"/.test(s)), r.json);
    await post(3, 'Bring gloves');
    r = await call('GET', '/api/divisions/Events/messages', { user: row(T, 4) });
    t('chat: history oldest first, with name, role badge and time', r.code === 200 && r.json.messages.map(m => m.body).join('|') === 'Stage crew meets at 3 pm|Bring gloves' && r.json.messages[1].from.badge === 'Division Lead' && r.json.messages[0].at && r.json.canModerate === false, r.json);
    t('chat: a President can read any division (badge President)', (await call('GET', '/api/divisions/Creative/messages', { user: row(T, 2) })).code === 200 && (await post(2, 'Well done all')).json.message.from.badge === 'President');
    const id1 = T.division_messages[0].id;
    t('moderation: a member cannot pin; the lead pins (pushed as update)', (await call('POST', `/api/divisions/Events/messages/${id1}/pin`, { user: row(T, 4), body: {} })).code === 403 &&
      (await call('POST', `/api/divisions/Events/messages/${id1}/pin`, { user: row(T, 3), body: {} })).code === 200 && T.division_messages[0].pinned === true && heard.some(s => /event: update/.test(s) && /"pinned":true/.test(s)));
    r = await call('GET', '/api/divisions/Events/messages', { user: row(T, 4) });
    t('chat: pinned announcements listed separately', r.json.pinned.length === 1 && r.json.pinned[0].id === id1);
    t('moderation: the lead deletes (soft, audited, body hidden); authors may delete their own', (await call('DELETE', `/api/divisions/Events/messages/${id1}`, { user: row(T, 3) })).code === 200 && T.division_messages[0].deleted_at &&
      T.audit_logs.some(a => a.action === 'chat.delete') && (await call('GET', '/api/divisions/Events/messages', { user: row(T, 4) })).json.messages[0].body === null &&
      (await call('DELETE', `/api/divisions/Events/messages/${T.division_messages[1].id}`, { user: row(T, 4) })).code === 403);
    await post(3, 'Doors open 2:30');
    r = await call('GET', '/api/bootstrap', { user: row(T, 4) });
    t('unread: messages from others since my last read (deleted ones not counted)', r.json.unread.Events === 3, r.json.unread); // lead x2 + President, not my own, not the deleted one
    await call('POST', '/api/divisions/Events/read', { user: row(T, 4), body: { lastId: T.division_messages.at(-1).id } });
    t('unread: marking read clears the badge', (await call('GET', '/api/bootstrap', { user: row(T, 4) })).json.unread.Events === 0);
    div.hub.remove('Events', client);
  }

  /* T5 screens */
  {
    const { T, app } = world();
    T.division_messages.push({ id: 1, division_key: 'Events', user_id: 3, body: 'Welcome to Events!', pinned: true, deleted_at: null, created_at: '2026-12-01T09:00:00Z' });
    const mia = await openAs(app, T, row(T, 4)); await mia.go('member', 'div'); await mia.settle();
    t('chat panel: history, pinned announcement, composer', /Welcome to Events!/.test(mia.app()) && /class="pins"/.test(mia.app()) && /id="chatIn"/.test(mia.app()) && /Division Lead/.test(mia.app()));
    mia.setVal('chatIn', 'On my way'); await mia.act('chatsend');
    t('sending from the composer saves the message', T.division_messages.some(m => m.body === 'On my way' && m.user_id === 4));
    await mia.act('divsel', { k: 'Creative' });
    t('a division I am not in shows no chat, just an invitation to join', !/id="chatIn"/.test(mia.app()) && /to read and post in its chat/.test(mia.text()));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e && e.stack || e); process.exit(1); });

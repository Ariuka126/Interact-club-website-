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
    t('bottom bar (member): Home, Divisions, Scan, Events, Passport go to real pages', bb(mia).join() === 'Home:home,Divisions:div,Scan:scan,Events:events,Passport:pass', bb(mia));
    const pat = await openAs(app, T, row(T, 2)); await pat.go('pres', 'center');
    t('bottom bar (President): groups without pages open All pages instead', bb(pat).join() === 'Home:center,Divisions:div,Scan:scan,Events:props,Passport:pass', bb(pat));
    await pat.act('pages');
    const listed = [...pat.modal().matchAll(/data-act="tab" data-t="(\w+)"/g)].map(m => m[1]);
    t('All pages sheet lists every page of the view, grouped', /All pages/.test(pat.modal()) && listed.length === 15 && /navhead">Roster &amp; Approvals/.test(pat.modal()), listed);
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

  /* ================= T6: member pass + friends ================= */
  {
    const { call, T } = world();
    const K = require('./lib');
    r = await call('GET', '/api/me/pass', { user: row(T, 4) });
    const code = r.json.code;
    t('pass: a 6-character friend code (no look-alike letters) and a live badge', r.code === 200 && /^[A-HJ-NP-Z2-9]{6}$/.test(code) && /^ICH1\.4\./.test(r.json.badge), r.json);
    t('pass: the code stays the same', (await call('GET', '/api/me/pass', { user: row(T, 4) })).json.code === code);
    r = await call('GET', '/api/members/lookup', { user: row(T, 5), query: { code: code.toLowerCase() } });
    t('lookup by code: small profile (name, divisions, level), no email or hours', r.code === 200 && r.json.profile.name === 'Mia Member' && r.json.profile.divisions.join() === 'Events & Operations' && r.json.profile.level === 'L1' &&
      !/@|hours/.test(JSON.stringify(r.json.profile)) && r.json.relation.state === 'none', r.json);
    t('lookup by live badge works; a forged or unknown code does not', (await call('GET', '/api/members/lookup', { user: row(T, 5), query: { badge: K.badgeToken(4) } })).json.profile.id === 4 &&
      (await call('GET', '/api/members/lookup', { user: row(T, 5), query: { badge: 'ICH1.4.1.AAAAAAAAAAAAAAAA' } })).code === 400 && (await call('GET', '/api/members/lookup', { user: row(T, 5), query: { code: 'ZZZZZZ' } })).code === 404);
    const add = (from, to) => call('POST', '/api/friends', { user: row(T, from), body: { userId: to } });
    t('request: yourself 400, unknown 404', (await add(5, 5)).code === 400 && (await add(5, 99)).code === 404);
    r = await add(5, 4);
    t('request: Max asks Mia (pending); asking twice is 409', r.code === 201 && r.json.state === 'requested' && (await add(5, 4)).code === 409);
    r = await call('GET', '/api/friends', { user: row(T, 4) });
    t('Mia sees the incoming request', r.json.incoming.length === 1 && r.json.incoming[0].name === 'Max Member' && r.json.friends.length === 0);
    const fid = r.json.incoming[0].friendshipId;
    t('only the person asked can answer', (await call('POST', `/api/friends/${fid}/accept`, { user: row(T, 5) })).code === 404);
    t('Mia accepts: both see each other as friends', (await call('POST', `/api/friends/${fid}/accept`, { user: row(T, 4) })).code === 200 &&
      (await call('GET', '/api/friends', { user: row(T, 5) })).json.friends[0].name === 'Mia Member');
    T.events.push({ id: 7, title: 'River Cleanup', sector: 'Community', hours: 2, capacity: 9, type: 'out', verification: '[]', is_active: 1 });
    T.signups.push({ id: 1, user_id: 4, event_id: 7, is_volunteer: 0 }, { id: 2, user_id: 5, event_id: 7, is_volunteer: 0 });
    T.division_members.push({ id: 50, division_key: 'Events', user_id: 5, term_id: 1, role: 'member' });
    r = await call('GET', '/api/friends', { user: row(T, 4) });
    t('friends list shows shared divisions and mutual events', r.json.friends[0].sharedDivisions.join() === 'Events & Operations' && r.json.friends[0].mutualEvents.join() === 'River Cleanup', r.json.friends[0]);
    t('asking someone who already asked you makes you friends at once', (await add(7, 4)).code === 201 && (await add(4, 7)).json.state === 'friends');
    t('unfriend: either side can remove it', (await call('DELETE', `/api/friends/${fid}`, { user: row(T, 5) })).code === 200 && (await call('GET', '/api/friends', { user: row(T, 4) })).json.friends.length === 1);
    t('admins have no pass', (await call('GET', '/api/me/pass', { user: row(T, 1) })).code === 403);
  }

  /* T6 screens */
  {
    const { T, app } = world();
    T.users.find(u => u.id === 5).friend_code = 'K7RM2Q';
    const mia = await openAs(app, T, row(T, 4)); await mia.go('member', 'friends');
    t('friends page: code box, my code, empty state', /id="fcode"/.test(mia.app()) && /Your code is <b class="mono">[A-HJ-NP-Z2-9]{6}<\/b>/.test(mia.app()) && /No friends yet/.test(mia.text()));
    mia.setVal('fcode', 'k7rm2q'); await mia.act('frfind');
    t('finding a code opens the profile card with Add friend', /Max Member/.test(mia.modal()) && /data-act="fradd" data-u="5">Add friend/.test(mia.modal()) && /L1 · Novice Interactor/.test(mia.modal()));
    await mia.act('fradd', { u: '5' });
    t('Add friend sends the request and shows it as waiting', /Friend request sent to Max Member/.test(mia.toast()) && /Waiting for an answer/.test(mia.text()) && mia.modal() === '');
  }

  /* ================= T7: one scanner ================= */
  {
    const { T, app } = world();
    const K = require('./lib');
    T.users.find(u => u.id === 5).friend_code = 'K7RM2Q';
    const mia = await openAs(app, T, row(T, 4));
    await mia.act('scan');
    t('Scan opens one scanner with a camera area and a typed-code box', /Point at a QR code/.test(mia.modal()) && /id="mReader"/.test(mia.modal()) && /id="mCode"/.test(mia.modal()));
    mia.setVal('mCode', 'k7rm2q'); await mia.act('mcode');
    t('a typed friend code opens that member\'s card', /Max Member/.test(mia.modal()) && /Add friend/.test(mia.modal()));
    await mia.act('scan'); mia.setVal('mCode', K.badgeToken(5)); await mia.act('mcode');
    t('a scanned member pass opens their card too', /Max Member/.test(mia.modal()));
    await mia.act('scan'); mia.setVal('mCode', 'hello world'); await mia.act('mcode');
    t('anything else gets a clear message', /not one of ours/.test(mia.el('#mScanMsg').innerHTML));
    const lee = await openAs(app, T, row(T, 3)); T.events.push({ id: 3, title: 'Drive', sector: 'Events', hours: 2, capacity: 9, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 });
    await lee.act('retry'); await lee.go('lead', 'review'); await lee.act('scan');
    t('officers also get their door check-in scanner from here', /door scanner/.test(lee.modal()) && /data-act="scanopen" data-id="3"/.test(lee.modal()));
  }

  /* ================= T8: event join QR ================= */
  {
    const { call, T, app } = world();
    T.events.push({ id: 1, title: 'Book Fair', sector: 'Events', hours: 2, capacity: 2, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1, shifts: '["Desk","Stage"]' },
      { id: 2, title: 'Zoo Day', sector: 'Community', hours: 3, capacity: 9, volunteer_slots: 0, type: 'out', verification: '[]', is_active: 1, waiver_required: 1 });
    t('join code: only the event\'s lead or a President', (await call('GET', '/api/events/1/join-qr', { user: row(T, 4) })).code === 403 && (await call('GET', '/api/events/1/join-qr', { user: row(T, 7) })).code === 403);
    r = await call('GET', '/api/events/1/join-qr', { user: row(T, 3) });
    const code = r.json.code;
    t('join code: made once and stable', r.code === 200 && /^ICHE\.[A-Za-z0-9_-]{12,40}$/.test(code) && (await call('GET', '/api/events/1/join-qr', { user: row(T, 2) })).json.code === code, r.json);
    const join = (u, c = code) => call('POST', '/api/events/join', { user: row(T, u), body: { code: c } });
    r = await join(4);
    t('scanning signs the member up (joined by QR, booth assigned)', r.code === 201 && r.json.title === 'Book Fair' && T.signups.some(s => s.user_id === 4 && s.event_id === 1 && s.joined_via === 'qr' && s.shift === 'Desk'), r.json);
    r = await join(4);
    t('scanning again says already registered', r.code === 409 && r.json.already === true);
    t('volunteers, admins and bad codes are refused', (await join(6)).code === 403 && (await join(1)).code === 403 && (await join(5, 'ICHE.nope-not-a-real-code')).code === 404 && (await join(5, 'hello')).code === 400);
    await join(5);
    t('a full event refuses', (await join(7)).code === 409 && !T.signups.some(s => s.user_id === 7));
    const zoo = (await call('GET', '/api/events/2/join-qr', { user: row(T, 2) })).json.code;
    r = await join(4, zoo);
    t('an event that needs a waiver asks for it instead of joining', r.code === 409 && r.json.needsWaiver === true && r.json.eventId === 2 && !T.signups.some(s => s.event_id === 2));
  }

  /* T8 screens */
  {
    const { call, T, app } = world();
    T.events.push({ id: 1, title: 'Book Fair', sector: 'Events', hours: 2, capacity: 9, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1, location: 'Hall', date_label: 'Dec 9' },
      { id: 2, title: 'Zoo Day', sector: 'Events', hours: 3, capacity: 9, volunteer_slots: 0, type: 'out', verification: '[]', is_active: 1, waiver_required: 1 });
    const lee = await openAs(app, T, row(T, 3)); await lee.go('lead', 'events');
    t('officer events show a Join QR button', /data-act="joinqr" data-id="1">Join QR/.test(lee.app()));
    await lee.act('joinqr', { id: '1' });
    t('Join QR opens a poster with title, date and place', /id="joinPoster"/.test(lee.modal()) && /Book Fair/.test(lee.modal()) && /Dec 9 · Hall/.test(lee.modal()) && /tap <b>Scan<\/b>/.test(lee.modal()));
    const code = (await call('GET', '/api/events/1/join-qr', { user: row(T, 3) })).json.code, zoo = (await call('GET', '/api/events/2/join-qr', { user: row(T, 3) })).json.code;
    const mia = await openAs(app, T, row(T, 4)); await mia.act('scan'); mia.setVal('mCode', code); await mia.act('mcode');
    t('scanning the poster joins and says so', /Joined Book Fair/.test(mia.toast()) && T.signups.some(s => s.user_id === 4 && s.event_id === 1) && mia.modal() === '', mia.toast());
    await mia.act('scan'); mia.setVal('mCode', zoo); await mia.act('mcode');
    t('a waiver event opens the waiver to sign instead', /Participation waiver/.test(mia.modal()) && /Zoo Day/.test(mia.modal()));
  }

  /* ================= T9: volunteer tasks + rotating check-in ================= */
  {
    const { call, T } = world();
    const K = require('./lib');
    T.events.push({ id: 1, title: 'Spring Fair', sector: 'Events', hours: 3, capacity: 50, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 });
    const mk = (u, body) => call('POST', '/api/tasks', { user: row(T, u), body: { eventId: 1, title: 'Stage Setup', hours: 2, ...body } });
    t('create: members and other divisions\' leads cannot', (await mk(4)).code === 403 && (await mk(7)).code === 403);
    t('create: bad hours / title / mode refused', (await mk(3, { hours: 0 })).code === 400 && (await mk(3, { hours: 1.1 })).code === 400 && (await mk(3, { title: 'x' })).code === 400 && (await mk(3, { approvalMode: 'maybe' })).code === 400);
    r = await mk(3, { capacity: 2 });
    const task = r.json.task;
    t('create: the Events lead makes "Stage Setup – 2 h" (pending approval, cap 2), audited', r.code === 201 && task.division === 'Events' && task.mode === 'pending' && T.audit_logs.some(a => a.action === 'task.create'), r.json);
    const photo = (await mk(2, { title: 'Photography', hours: 1.5, division: 'Creative', approvalMode: 'auto' })).json.task;
    t('token: members cannot see it; the lead gets a QR code + 6-digit PIN that last 45 s', (await call('GET', `/api/tasks/${task.id}/token`, { user: row(T, 4) })).code === 403 &&
      (r = await call('GET', `/api/tasks/${task.id}/token`, { user: row(T, 3) }), r.code === 200 && /^ICHT\./.test(r.json.code) && /^\d{6}$/.test(r.json.pin) && r.json.expiresIn <= 45), r.json);
    const ck = (u, body) => call('POST', '/api/tasks/checkin', { user: row(T, u), body });
    r = await ck(4, { code: K.taskToken(task.id) });
    t('check-in by QR: hours logged as pending for review, record kept', r.code === 201 && r.json.status === 'pending' && r.json.task.title === 'Stage Setup' &&
      T.hour_logs.some(l => l.user_id === 4 && l.task_id === task.id && l.status === 'pending' && l.hours === 2 && l.day === 1000 + task.id && l.event_id === 1) && T.task_checkins.some(c => c.task_id === task.id && c.method === 'qr' && !c.offline), r.json);
    t('a second check-in to the same task is refused', (r = await ck(4, { code: K.taskToken(task.id) }), r.code === 409 && r.json.duplicate === true));
    t('anti-cheat: an expired code (2 minutes old) is refused', (await ck(5, { code: K.taskToken(task.id, Date.now() - 120000) })).code === 400);
    t('anti-cheat: a forged code (task id changed) is refused', (await ck(5, { code: K.taskToken(task.id).replace(`ICHT.${task.id}.`, `ICHT.${photo.id}.`) })).code === 400);
    const w = K.taskWindow();
    t('PIN: the right 6 digits check you in; wrong digits do not', (await ck(7, { pin: '000000' === K.taskPin(task.id, w) ? '111111' : '000000' })).code === 400 && (r = await ck(7, { pin: K.taskPin(task.id, w) }), r.code === 201 && T.task_checkins.at(-1).method === 'pin'));
    t('capacity: a third volunteer is turned away', (await ck(2, { code: K.taskToken(task.id) })).code === 409);
    r = await ck(4, { code: K.taskToken(photo.id) });
    t('auto-approve task: hours approved at once', r.code === 201 && r.json.status === 'approved' && T.hour_logs.some(l => l.task_id === photo.id && l.status === 'approved'));
    r = await ck(5, { code: K.taskToken(photo.id, Date.now() - 10 * 60000), queued: true, scannedAt: new Date(Date.now() - 10 * 60000).toISOString() });
    t('offline queue: a scan saved 10 min ago is accepted, but always waits for review', r.code === 201 && r.json.status === 'pending' && r.json.offline === true && T.task_checkins.some(c => c.user_id === 5 && c.offline && c.method === 'offline_qr'), r.json);
    t('offline queue: older than 20 minutes is refused', (await ck(3, { code: K.taskToken(photo.id, Date.now() - 25 * 60000), queued: true })).code === 400);
    t('volunteers cannot check in to tasks', (await ck(6, { code: K.taskToken(photo.id) })).code === 403);
    await call('PATCH', `/api/tasks/${photo.id}`, { user: row(T, 2), body: { active: false } });
    t('a closed task refuses check-ins and shows no code', (await ck(3, { code: K.taskToken(photo.id) })).code === 409 && (await call('GET', `/api/tasks/${photo.id}/token`, { user: row(T, 2) })).code === 409);
    r = await call('GET', '/api/tasks', { user: row(T, 4), query: { eventId: 1 } });
    t('list: tasks of the event with counts and my status', r.json.tasks.length === 2 && r.json.tasks[0].checkedIn === 2 && r.json.tasks[0].mine === true && r.json.tasks[0].canManage === false, r.json.tasks);
    r = await call('GET', '/api/bootstrap', { user: row(T, 3) });
    t('the Events lead sees the pending task hours in the normal approvals', r.json.logs.some(l => l.uid === 4 && l.status === 'pending' && l.eid === 1));
  }

  /* T9 screens */
  {
    const { call, T, app } = world();
    const K = require('./lib');
    T.events.push({ id: 1, title: 'Spring Fair', sector: 'Events', hours: 3, capacity: 50, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 });
    const lee = await openAs(app, T, row(T, 3)); await lee.go('lead', 'events');
    t('officer events show a Tasks button', /data-act="vtfor" data-id="1">Tasks/.test(lee.app()));
    await lee.act('vtfor', { id: '1' });
    t('task manager: empty list and a New task form', /No tasks yet/.test(lee.modal()) && /id="tk-t"/.test(lee.modal()));
    lee.setVal('tk-t', 'Registration Desk'); lee.setVal('tk-h', '2'); lee.setVal('tk-d', 'Events'); lee.setVal('tk-m', 'pending'); await lee.act('vtadd', { e: '1' });
    t('adding a task lists it with Show code', /Task added: Registration Desk/.test(lee.toast()) && /Registration Desk/.test(lee.modal()) && /data-act="vtproj"/.test(lee.modal()), lee.toast());
    const id = T.volunteer_tasks[0].id;
    await lee.act('vtproj', { id: String(id) });
    t('projector: PIN and title filled from the live code', lee.el('#tpPin').textContent === K.taskPin(id, K.taskWindow()) && lee.el('#tpTitle').textContent === 'Registration Desk');
    const mia = await openAs(app, T, row(T, 4)); await mia.act('scan'); mia.setVal('mCode', K.taskPin(id, K.taskWindow())); await mia.act('mcode');
    t('member types the PIN: confirmation screen, pending, toast', /Checked into Registration Desk/.test(mia.modal()) && /Waiting for your Sector Head/.test(mia.modal()) && /Checked into Registration Desk/.test(mia.toast()));
    await mia.act('cic'); await mia.go('member', 'home');
    t('my logs name the task; the event\'s own check-in is unaffected', /Registration Desk · Spring Fair/.test(mia.text()));
    await mia.go('member', 'events');
    t('the event card still offers its own check-in', /data-act="signup" data-id="1"|data-act="ci" data-id="1"/.test(mia.app()));
  }

  /* ================= T11: approvals drawer ================= */
  {
    const { call, T, app } = world();
    T.events.push({ id: 1, title: 'Fair', sector: 'Events', hours: 2, capacity: 50, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 },
      { id: 2, title: 'Mural', sector: 'Creative', hours: 2, capacity: 50, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 });
    T.hour_logs.push({ id: 1, user_id: 4, event_id: 1, hours: 2, day: 1, status: 'pending' }, { id: 2, user_id: 5, event_id: 1, hours: 2, day: 1, status: 'pending' },
      { id: 3, user_id: 4, event_id: 2, hours: 2, day: 1, status: 'pending' }, { id: 4, user_id: 3, event_id: 1, hours: 2, day: 1, status: 'pending' });
    const batch = (u, body) => call('POST', '/api/hours/batch-review', { user: row(T, u), body });
    t('batch: status and ids are checked; rejecting needs a note', (await batch(3, { ids: [1], status: 'maybe' })).code === 400 && (await batch(3, { ids: [], status: 'approved' })).code === 400 && (await batch(3, { ids: [2], status: 'rejected' })).code === 400);
    r = await batch(3, { ids: [1, 2, 3, 4], status: 'approved' });
    t('batch: the lead approves their sector only, never their own hours', r.code === 200 && r.json.done === 2 && T.hour_logs.find(l => l.id === 1).status === 'approved' && T.hour_logs.find(l => l.id === 3).status === 'pending' &&
      T.hour_logs.find(l => l.id === 4).status === 'pending' && r.json.results.find(x => x.id === 4).error === 'Your own hours.', r.json);
    r = await batch(2, { ids: [3, 4], status: 'rejected', note: 'No photo proof' });
    t('batch: a President rejects with a note (audited)', r.json.done === 2 && T.hour_logs.find(l => l.id === 3).status === 'rejected' && T.audit_logs.some(a => a.action === 'hours.reject' && a.details.note === 'No photo proof'));
    t('batch: already-decided entries are reported, not changed', (await batch(2, { ids: [1], status: 'rejected', note: 'oops wrong' })).json.results[0].error === 'Already approved.');
  }

  /* T11 screens */
  {
    const { T, app } = world();
    T.events.push({ id: 1, title: 'Fair', sector: 'Events', hours: 2, capacity: 50, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 });
    T.hour_logs.push({ id: 1, user_id: 4, event_id: 1, hours: 2, day: 1, status: 'pending', created_at: '2026-12-01T10:00:00Z' }, { id: 2, user_id: 5, event_id: 1, hours: 2, day: 1, status: 'pending', created_at: '2026-12-01T11:00:00Z' });
    const pat = await openAs(app, T, row(T, 2)); await pat.go('pres', 'center');
    t('Command Center: three tiles open drawers and explain their rule', ['pending', 'flagged', 'keep'].every(k => new RegExp(`data-act="drawer" data-k="${k}"`).test(pat.app())) && (pat.app().match(/class="tip"/g) || []).length === 3);
    await pat.act('drawer', { k: 'pending' });
    t('pending drawer: both entries with checkboxes and one-click buttons', /Pending approvals/.test(pat.modal()) && /id="bsel-1"/.test(pat.modal()) && /id="bsel-2"/.test(pat.modal()) && /Approve selected/.test(pat.modal()));
    pat.setChecked('bsel-1', true); pat.setChecked('bsel-2', true); await pat.act('batch', { s: 'approved' });
    t('Approve selected: both approved, toast, drawer refreshed', T.hour_logs.every(l => l.status === 'approved') && /Hours approved: 2/.test(pat.toast()) && /Nothing waiting/.test(pat.modal()), pat.toast());
    await pat.act('drawer', { k: 'keep' });
    t('keeplist drawer lists volunteers with Promote', /Vic Volunteer/.test(pat.modal()) && /data-act="promote" data-id="6"/.test(pat.modal()));
  }

  /* ================= T12: My Passport ================= */
  {
    const { T, app } = world();
    T.events.push({ id: 1, title: 'River Cleanup', sector: 'Community', hours: 6.5, capacity: 50, volunteer_slots: 0, type: 'out', verification: '[]', is_active: 1 });
    T.hour_logs.push({ id: 1, user_id: 4, event_id: 1, hours: 6.5, day: 1, status: 'approved', created_at: '2026-11-01T10:00:00Z' });
    const mia = await openAs(app, T, row(T, 4)); await mia.go('member', 'pass'); await mia.settle();
    t('passport: name, current tier and the exact hours to the next tier', /Member passport/.test(mia.text()) && /L1 Novice Interactor/.test(mia.text()) && /3\.5 h more to reach L2 Active Change Maker/.test(mia.text()), mia.text().slice(0, 600));
    t('passport: the tier track marks progress inside the current tier (65%)', /class="tier on"><span>L1<\/span><i style="width:65%">/.test(mia.app()));
    t('passport: events served, pass with friend code, PDF button', /River Cleanup/.test(mia.text()) && /My pass · <span class="mono">[A-HJ-NP-Z2-9]{6}<\/span>/.test(mia.app()) && /data-act="certpdf"/.test(mia.app()));
    await mia.act('certpdf', { m: '4' });
    t('Download PDF fetches the certificate data (the PDF itself is drawn by the browser)', mia.state.calls.includes('GET /api/certificate/4'));
  }

  /* ================= T13: academic terms ================= */
  {
    const { call, T, app } = world();
    T.events.push({ id: 1, title: 'Fair', sector: 'Events', hours: 2, capacity: 50, volunteer_slots: 0, type: 'in', verification: '[]', is_active: 1 });
    T.hour_logs.push({ id: 1, user_id: 4, event_id: 1, hours: 2, day: 1, status: 'approved', term_id: 1 }, { id: 2, user_id: 4, event_id: 1, hours: 3, day: 2, status: 'pending', term_id: 1 });
    t('terms: only Presidents create; dates checked', (await call('POST', '/api/terms', { user: row(T, 3), body: { label: '2027–2028', startsOn: '2027-09-01', endsOn: '2028-08-31' } })).code === 403 &&
      (await call('POST', '/api/terms', { user: row(T, 2), body: { label: '2027–2028', startsOn: '2028-09-01', endsOn: '2027-08-31' } })).code === 400);
    r = await call('POST', '/api/terms', { user: row(T, 2), body: { label: '2027–2028', startsOn: '2027-09-01', endsOn: '2028-08-31' } });
    const next = r.json.term;
    t('terms: a President prepares the next term (not current yet)', r.code === 201 && next.is_current === false);
    r = await call('POST', `/api/terms/${next.id}/current`, { user: row(T, 2) });
    t('cannot start a new term while hours are still waiting', r.code === 409 && /1 hour entry is still waiting/.test(r.json.error), r.json);
    T.hour_logs[1].status = 'approved';
    r = await call('POST', `/api/terms/${next.id}/current`, { user: row(T, 2) });
    t('starting the term archives the old one; Sector Heads carry over as leads; rosters start fresh', r.code === 200 && T.academic_terms.find(x => x.id === 1).archived === true &&
      T.academic_terms.find(x => x.id === next.id).is_current === true && T.division_members.filter(m => m.term_id === next.id).map(m => m.user_id + ':' + m.role).sort().join() === '3:lead,7:lead', T.division_members.filter(m => m.term_id === next.id));
    T.hour_logs.push({ id: 3, user_id: 4, event_id: 1, hours: 1, day: 3, status: 'approved', term_id: next.id });
    r = await call('GET', '/api/bootstrap', { user: row(T, 2) });
    t('totals default to the new term', r.json.members.find(m => m.id === 4).in === 1 && r.json.viewTerm.id === next.id && r.json.terms.length === 2);
    r = await call('GET', '/api/bootstrap', { user: row(T, 2), query: { term: '1' } });
    t('the archive still shows last year\'s totals', r.json.members.find(m => m.id === 4).in === 5 && r.json.viewTerm.label === '2026–2027' && r.json.viewTerm.archived === true);
    t('stats follow the chosen term', (await call('GET', '/api/stats/', { user: row(T, 2), query: { term: '1' } })).json.totalHours === 5 && (await call('GET', '/api/stats/', { user: row(T, 2) })).json.totalHours === 1);
    t('an archived term cannot be made current again', (await call('POST', '/api/terms/1/current', { user: row(T, 2) })).code === 409);
    const pat = await openAs(app, T, row(T, 2)); await pat.go('pres', 'terms');
    t('Terms page and the sidebar term picker', /Academic terms/.test(pat.text()) && /data-ch="termview"/.test(pat.app()) && /2026–2027 \(archive\)/.test(pat.app()));
    await pat.go('pres', 'center'); pat.X.S.termView = '1'; await pat.act('retry'); await pat.settle(); await pat.go('pres', 'center');
    t('viewing the archive shows a read-only banner', /archived, read-only/.test(pat.text()) && /Back to 2027–2028/.test(pat.text()), pat.text().slice(0, 300));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e && e.stack || e); process.exit(1); });

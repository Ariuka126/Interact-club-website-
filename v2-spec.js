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
    t('bottom bar (member): Home, Divisions, Scan, Events, Passport go to real pages', bb(mia).join() === 'Home:home,Divisions:roles,Scan:scan,Events:events,Passport:cert', bb(mia));
    const pat = await openAs(app, T, row(T, 2)); await pat.go('pres', 'center');
    t('bottom bar (President): groups without pages open All pages instead', bb(pat).join() === 'Home:center,Divisions:pages,Scan:scan,Events:props,Passport:pages', bb(pat));
    await pat.act('pages');
    const listed = [...pat.modal().matchAll(/data-act="tab" data-t="(\w+)"/g)].map(m => m[1]);
    t('All pages sheet lists every page of the view, grouped', /All pages/.test(pat.modal()) && listed.length === 11 && /navhead">Roster &amp; Approvals/.test(pat.modal()), listed);
    await pat.act('tab', { t: 'audit' });
    t('choosing a page closes the sheet and opens it', pat.modal() === '' && pat.X.S.tab.pres === 'audit');
    t('the shell keeps the sidebar nav for wide screens', /<nav class="tabs" role="tablist">/.test(pat.app()) && /class="pagesbtn" data-act="pages"/.test(pat.app()));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e && e.stack || e); process.exit(1); });

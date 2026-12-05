// The REAL auth.js (with real bcrypt), the admin password reset, the "choose a new password" gate,
// security headers and the corrected member count. Run: node auth-spec.js
const { loadApp } = require('./harness');
let pass = 0, fail = 0;
const t = (n, c, d) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : (d === undefined ? '' : JSON.stringify(d).slice(0, 300))); };
const bcrypt = require('bcryptjs');
const U = (id, role, name, extra = {}) => ({ id, name, email: name.toLowerCase().replace(/\W/g, '') + '@x.com', role, sector: null, password_hash: bcrypt.hashSync('Original-pass-1', 4), promotion_requested: 0, created_at: '2026-01-0' + id + 'T00:00:00Z', ...extra });

(async () => {
  const T = { users: [U(1, 'admin', 'Ann Admin'), U(2, 'pres', 'Pat President'), U(3, 'member', 'Mia Member'), U(4, 'volunteer', 'Vic Volunteer')] };
  const { call, app } = loadApp(T);
  const auth = require('./auth'), { passwordGate, securityHeaders, CSP } = require('./middleware');
  const session = () => ({ userId: null, regenerate(cb) { this.userId = null; this.fresh = (this.fresh || 0) + 1; cb(); }, save(cb) { cb(); }, destroy(cb) { cb(); } });
  async function A(method, p, body = {}, user = null, sess = session()) {
    const out = { code: 200, json: null }; const req = { body, user, session: sess, app, params: {}, query: {} };
    const res = { status(c) { out.code = c; return res; }, json(j) { out.json = j; return res; }, clearCookie() { return res; }, set() { return res; } };
    let err = null; await auth.dispatch(method, p, req, res).catch(e => { err = e; });
    if (err) { out.code = 500; out.json = { error: String(err.message) }; }
    out.session = sess; return out;
  }
  const row = id => T.users.find(u => u.id === id);
  const pub = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, sector: u.sector, must_change_password: u.must_change_password });

  // ---- register: the page sends name, email, password (no confirm); that must work ----
  let r = await A('POST', '/register', { name: 'Nara Newcomer', email: 'Nara@X.com', password: 'Sunrise-2026' });
  t('register: works without a confirm field (what the page actually sends)', r.code === 201 && r.json.user.role === 'volunteer' && r.json.user.email === 'nara@x.com' && r.session.userId === r.json.user.id, r.json);
  t('...the password is stored as a bcrypt hash, never in plain text', /^\$2[aby]\$/.test(T.users.at(-1).password_hash) && !JSON.stringify(T.users.at(-1)).includes('Sunrise-2026'));
  r = await A('POST', '/register', { name: 'Odd Client', email: 'odd@x.com', password: 'Sunrise-2026', confirmPassword: 'Sunrise-2027' });
  t('register: a client that does send a confirm value still gets it checked', r.code === 400 && /don't match/.test(r.json.error));
  r = await A('POST', '/register', { name: 'Short', email: 'short@x.com', password: 'short' });
  t('register: short passwords are refused', r.code === 400 && /at least 8/.test(r.json.error));
  r = await A('POST', '/register', { name: 'Dup', email: 'MIAMEMBER@x.com', password: 'Sunrise-2026' });
  t('register: an existing email is refused', r.code === 409);

  // ---- login ----
  r = await A('POST', '/login', { email: 'miamember@x.com', password: 'Original-pass-1' });
  t('login: right password signs in with a fresh session; no reset pending', r.code === 200 && r.session.userId === 3 && r.session.fresh === 1 && r.json.user.mustChange === false);
  r = await A('POST', '/login', { email: 'miamember@x.com', password: 'wrong-pass-1' });
  t('login: wrong password is the generic message', r.code === 401 && r.json.error === 'Invalid email or password.');

  // ---- admin reset ----
  r = await call('POST', '/api/admin/reset-password', { user: pub(row(2)), body: { targetUserId: 3 } });
  t('reset: a President is not an admin, so it is refused', r.code === 403);
  r = await call('POST', '/api/admin/reset-password', { user: pub(row(1)), body: { targetUserId: 1 } });
  t('reset: an admin cannot reset their own account here', r.code === 400 && /Change password/.test(r.json.error));
  r = await call('POST', '/api/admin/reset-password', { user: pub(row(1)), body: { targetUserId: 3 } });
  const temp = r.json && r.json.tempPassword;
  t('reset: the admin gets a readable 12-character temporary password, shown once (no-store)', r.code === 200 && /^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/.test(temp) && !/[IO01]/.test(temp.replace(/-/g, '')) && r.hdr['Cache-Control'] === 'no-store', r.json);
  t('...the member must change it; only its hash is stored; the reset is audit-logged', row(3).must_change_password === true && bcrypt.compareSync(temp, row(3).password_hash) && !JSON.stringify(T.users).includes(temp)
    && T.audit_logs.some(a => a.action === 'user.password_reset' && String(a.entity_id) === '3' && a.actor_id === 1), T.audit_logs.at(-1));
  r = await A('POST', '/login', { email: 'miamember@x.com', password: 'Original-pass-1' });
  t('...the old password stops working at once', r.code === 401);
  r = await A('POST', '/login', { email: 'miamember@x.com', password: temp });
  t('...logging in with the temporary password says a new one is needed', r.code === 200 && r.json.user.mustChange === true);

  // ---- the gate: nothing but auth answers until the password is changed ----
  const gate = (url, user) => { const out = { code: 0, json: null, next: false }; passwordGate({ originalUrl: url, user }, { status(c) { out.code = c; return this; }, json(j) { out.json = j; return this; } }, () => { out.next = true; }); return out; };
  t('gate: a member with a temporary password gets 403 mustChange on the API', gate('/api/bootstrap', row(3)).code === 403 && gate('/api/bootstrap', row(3)).json.mustChange === true);
  t('gate: ...but the auth routes still answer (me, change-password, logout)', ['/api/auth/me', '/api/auth/change-password', '/api/auth/logout'].every(u => gate(u, row(3)).next));
  t('gate: the page itself and its files still load, so the member can reach the change-password screen', ['/', '/index.html', '/crest.webp', '/manifest.webmanifest'].every(u => gate(u, row(3)).next));
  t('gate: look-alike paths are still gated', gate('/api/authority', row(3)).code === 403 && gate('/api?x=1', row(3)).code === 403);
  t('gate: everyone else passes', gate('/api/bootstrap', row(2)).next && gate('/api/bootstrap', null).next);

  // ---- change password ----
  const me = { ...pub(row(3)) };
  r = await A('POST', '/change-password', { current: 'nope-nope-1', password: 'Brand-new-pass-1' }, me);
  t('change: wrong current password is refused', r.code === 400 && /current password/.test(r.json.error));
  r = await A('POST', '/change-password', { current: temp, password: temp }, me);
  t('change: the new password must differ from the current one', r.code === 400 && /different/.test(r.json.error));
  r = await A('POST', '/change-password', { current: temp, password: 'short' }, me);
  t('change: the length rule applies', r.code === 400 && /at least 8/.test(r.json.error));
  r = await A('POST', '/change-password', { current: temp, password: 'Brand-new-pass-1' }, null);
  t('change: needs a login', r.code === 401);
  r = await A('POST', '/change-password', { current: temp, password: 'Brand-new-pass-1' }, me);
  t('change: works; the flag clears, the time is recorded, the session id is renewed', r.code === 200 && r.json.user.mustChange === false && row(3).must_change_password === false && !!row(3).password_changed_at && r.session.fresh === 1 && r.session.userId === 3, r.json);
  r = await A('POST', '/login', { email: 'miamember@x.com', password: 'Brand-new-pass-1' });
  t('...and the new password logs in normally', r.code === 200 && r.json.user.mustChange === false);
  t('...the gate lets the member through again', gate('/api/bootstrap', row(3)).next);

  // ---- before 008 is run: reset says which file is needed, nothing breaks ----
  {
    const T2 = { users: [U(1, 'admin', 'Ann Admin'), U(3, 'member', 'Mia Member')] };
    const L2 = loadApp(T2); const real = L2.app.locals.supabase;
    L2.app.locals.supabase = { from(n) { const b = real.from(n); const sel = b.select; b.select = (c, o) => (/must_change/.test(c || '') ? { limit: () => Promise.resolve({ data: null, error: { code: '42703', message: 'column users.must_change_password does not exist' } }) } : sel.call(b, c, o)); return b; } };
    r = await L2.call('POST', '/api/admin/reset-password', { user: { id: 1, role: 'admin' }, body: { targetUserId: 3 } });
    t('no 008 yet: reset answers 503 naming 008_password_reset.sql and changes nothing', r.code === 503 && /008_password_reset\.sql/.test(r.json.error) && bcrypt.compareSync('Original-pass-1', T2.users[1].password_hash), r.json);
  }

  // ---- security headers ----
  const hdr = {}; securityHeaders(true)({}, { setHeader: (k, v) => { hdr[k] = v; } }, () => {});
  t('headers: CSP limits scripts to this site + jsDelivr, fonts to Google, no framing or plugins', /script-src 'self' 'unsafe-inline' https:\/\/cdn\.jsdelivr\.net(;|$)/.test(CSP) && /font-src[^;]*fonts\.gstatic\.com/.test(CSP) && /frame-ancestors 'none'/.test(CSP) && /object-src 'none'/.test(CSP) && /connect-src 'self'(;|$)/.test(CSP));
  t('headers: nosniff, DENY framing, referrer policy, camera/location only for this site, HSTS in production', hdr['X-Content-Type-Options'] === 'nosniff' && hdr['X-Frame-Options'] === 'DENY' && /strict-origin/.test(hdr['Referrer-Policy']) && /camera=\(self\)/.test(hdr['Permissions-Policy']) && /max-age=31536000/.test(hdr['Strict-Transport-Security']));
  const hdr2 = {}; securityHeaders(false)({}, { setHeader: (k, v) => { hdr2[k] = v; } }, () => {});
  t('headers: no HSTS on local http', !hdr2['Strict-Transport-Security'] && !!hdr2['Content-Security-Policy']);
  const page = require('fs').readFileSync(__dirname + '/public/index.html', 'utf8');
  const hosts = [...new Set([...page.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map(m => m[1]))];
  t('headers: every outside host the page loads from is allowed by the CSP', hosts.every(h => CSP.includes('https://' + h)), hosts);

  // ---- Command Center member count ----
  r = await call('GET', '/api/stats/', { user: pub(row(2)) });
  t('stats: "Active members" counts members, Sector Heads and Presidents, not admins or volunteers', r.json.activeMembers === 2, r.json.activeMembers); // Pat + Mia; Ann is admin, Vic and Nara are volunteers

  console.log(`\nauth: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });

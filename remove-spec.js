// Removing people from the club (and restoring them) and deleting accounts. Run: node remove-spec.js
const { loadApp } = require('./harness');
const bcrypt = require('bcryptjs');
let pass = 0, fail = 0;
const t = (n, c, d) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : (d === undefined ? '' : JSON.stringify(d).slice(0, 300))); };
const HASH = bcrypt.hashSync('Original-pass-1', 4);
const U = (id, role, name, sector = null) => ({ id, name, email: name.toLowerCase().replace(/\W/g, '') + '@x.com', role, sector, password_hash: HASH, promotion_requested: 0, created_at: '2026-01-0' + id + 'T00:00:00Z' });
const ev = (id, active) => ({ id, title: 'Event ' + id, sector: 'Events', hours: 2, capacity: 9, volunteer_slots: 0, location: 'Hall', date_label: 'Nov ' + id, type: 'in', verification: '["qr"]', shifts: null, points: null, days: null, waiver_required: 0, is_setup: 0, is_active: active, lat: null, lng: null, created_by: 3, created_at: '2026-01-01T00:00:00Z' });

(async () => {
  const T = {
    users: [U(1, 'admin', 'Ann Admin'), U(2, 'pres', 'Pat President'), U(3, 'lead', 'Lee Lead', 'Events'), U(4, 'member', 'Mia Member', 'Events'), U(5, 'member', 'Max Member', 'Creative'), U(6, 'volunteer', 'Vic Volunteer'), U(7, 'pres', 'Paz President')],
    events: [ev(1, 1), ev(2, 0)],
    signups: [{ id: 1, user_id: 4, event_id: 1, is_volunteer: 0, shift: null }, { id: 2, user_id: 4, event_id: 2, is_volunteer: 0, shift: null }, { id: 3, user_id: 5, event_id: 1, is_volunteer: 0, shift: null }],
    hour_logs: [{ id: 1, user_id: 4, event_id: 2, hours: 3, status: 'approved', created_at: '2026-02-01T00:00:00Z', flagged: 0 }],
  };
  const { call, app } = loadApp(T);
  const auth = require('./auth');
  const row = id => T.users.find(u => u.id === id);
  const as = id => ({ id, name: row(id).name, email: row(id).email, role: row(id).role, sector: row(id).sector });
  const R = (path, by, body) => call('POST', '/api/roster/' + path, { user: as(by), body });
  const loginAs = async (email, password) => {
    const out = { code: 200, json: null };
    const req = { body: { email, password }, user: null, session: { regenerate(cb) { cb(); }, save(cb) { cb(); } }, app, params: {}, query: {} };
    const res = { status(c) { out.code = c; return res; }, json(j) { out.json = j; return res; } };
    await auth.dispatch('POST', '/login', req, res); return out;
  };

  // ---- who may act ----
  let r = await R('remove', 3, { userId: 4, reason: 'Left the school' });
  t('a Sector Head cannot remove anyone', r.code === 403);
  r = await R('remove', 2, { userId: 2, reason: 'Testing myself' });
  t('nobody can remove their own account', r.code === 400 && /your own/.test(r.json.error));
  r = await R('remove', 2, { userId: 7, reason: 'Disagreement' });
  t('a President cannot remove the other President', r.code === 403 && /Only an admin/.test(r.json.error));
  r = await R('remove', 2, { userId: 1, reason: 'Disagreement' });
  t('a President cannot remove an admin', r.code === 403);
  r = await R('remove', 2, { userId: 4, reason: 'x' });
  t('a reason is required (it goes in the audit log)', r.code === 400 && /reason/.test(r.json.error));

  // ---- remove ----
  r = await R('remove', 2, { userId: 4, reason: 'Left the school' });
  t('a President removes a member from the club', r.code === 200 && row(4).role === 'removed' && row(4).removed_prev_role === 'member' && row(4).removed_by === 2 && row(4).removed_reason === 'Left the school', r.json);
  t('...they leave every active event, but past sign-ups and approved hours stay', !T.signups.some(s => s.user_id === 4 && s.event_id === 1) && T.signups.some(s => s.user_id === 4 && s.event_id === 2) && T.hour_logs.some(l => l.user_id === 4 && l.status === 'approved'));
  t('...other people\'s sign-ups are untouched', T.signups.some(s => s.user_id === 5 && s.event_id === 1));
  t('...and it is audit-logged with the reason', T.audit_logs.some(a => a.action === 'member.remove' && String(a.entity_id) === '4' && a.details.reason === 'Left the school'));
  r = await R('remove', 2, { userId: 4, reason: 'Again' });
  t('removing twice says so', r.code === 409);

  // ---- what a removed person sees ----
  r = await loginAs('miamember@x.com', 'Original-pass-1');
  t('a removed person cannot log in (with the right password they are told why)', r.code === 403 && /removed from the club/.test(r.json.error), r.json);
  r = await loginAs('miamember@x.com', 'wrong-pass-1');
  t('...with a wrong password it is the usual generic message (reveals nothing)', r.code === 401 && r.json.error === 'Invalid email or password.');
  r = await call('GET', '/api/bootstrap', { user: as(2) });
  t('the roster no longer lists them; Presidents get the removed list with the reason', r.code === 200 && !r.json.members.some(m => m.id === 4) && r.json.removed.length === 1 && r.json.removed[0].name === 'Mia Member' && r.json.removed[0].prevRole === 'member' && r.json.removed[0].reason === 'Left the school', r.json.removed);
  r = await call('GET', '/api/bootstrap', { user: as(5) });
  t('members do not see who was removed', r.code === 200 && r.json.removed.length === 0 && !r.json.members.some(m => m.id === 4));
  r = await call('POST', '/api/admin/update-role', { user: as(1), body: { targetUserId: 4, newRole: 'member' } });
  t('the Admin Panel role switch cannot quietly undo a removal', r.code === 409 && /Restore/.test(r.json.error));

  // ---- restore ----
  r = await R('restore', 2, { userId: 4 });
  t('Restore brings them back with their old role and clears the removal', r.code === 200 && row(4).role === 'member' && row(4).removed_at === null && row(4).removed_reason === null && T.audit_logs.some(a => a.action === 'member.restore'), r.json);
  r = await R('restore', 2, { userId: 4 });
  t('restoring someone who is not removed says so', r.code === 409);
  r = await loginAs('miamember@x.com', 'Original-pass-1');
  t('...and they can log in again', r.code === 200);

  // ---- officers ----
  r = await R('remove', 1, { userId: 7, reason: 'Graduated' });
  t('an admin can remove a President', r.code === 200 && row(7).role === 'removed' && row(7).removed_prev_role === 'pres');
  r = await R('restore', 2, { userId: 7 });
  t('a President cannot restore a removed President', r.code === 403);
  r = await R('restore', 1, { userId: 7 });
  t('an admin restores a President as a member (the seat may be filled now)', r.code === 200 && row(7).role === 'member' && r.json.role === 'member');
  r = await R('remove', 2, { userId: 3, reason: 'Stepped down' });
  t('a President can remove a Sector Head', r.code === 200 && row(3).role === 'removed' && row(3).removed_prev_role === 'lead');

  // ---- delete ----
  r = await R('delete', 2, { userId: 6, reason: 'Duplicate account', confirmName: 'Vic' });
  t('delete needs the full name typed', r.code === 400 && /Type Vic Volunteer exactly/.test(r.json.error) && !!row(6));
  r = await R('delete', 2, { userId: 6, reason: 'x', confirmName: 'Vic Volunteer' });
  t('delete needs a reason', r.code === 400 && !!row(6));
  r = await R('delete', 2, { userId: 1, reason: 'Duplicate account', confirmName: 'Ann Admin' });
  t('a President cannot delete an admin', r.code === 403 && !!row(1));
  r = await R('delete', 2, { userId: 6, reason: 'Duplicate account', confirmName: '  vic   VOLUNTEER ' });
  t('the name match ignores case and extra spaces; the account is deleted and audit-logged', r.code === 200 && !row(6) && T.audit_logs.some(a => a.action === 'member.delete' && a.details.email === 'vicvolunteer@x.com' && a.details.reason === 'Duplicate account'), r.json);
  r = await R('delete', 2, { userId: 3, reason: 'Removed already', confirmName: 'Lee Lead' });
  t('someone already removed can then be deleted', r.code === 200 && !row(3));
  r = await R('delete', 2, { userId: 99, reason: 'Nobody', confirmName: 'X' });
  t('deleting someone who does not exist is a 404', r.code === 404);

  // ---- the database refuses (records that must be kept) ----
  {
    const T2 = { users: [U(1, 'admin', 'Ann Admin'), U(2, 'pres', 'Pat President'), U(5, 'member', 'Max Member')] };
    const L2 = loadApp(T2); const real = L2.app.locals.supabase;
    L2.app.locals.supabase = { from(n) { const b = real.from(n); if (n === 'users') b.delete = () => ({ eq: () => Promise.resolve({ error: { code: '23503', message: 'violates foreign key constraint' } }) }); return b; } };
    r = await L2.call('POST', '/api/roster/delete', { user: { id: 2, role: 'pres', name: 'Pat President', email: 'p@x.com' }, body: { userId: 5, reason: 'Left', confirmName: 'Max Member' } });
    t('if the database must keep linked records, delete says to use Remove instead', r.code === 409 && /Remove from club instead/.test(r.json.error) && T2.users.some(u => u.id === 5), r.json);
  }
  // ---- before 009 is run ----
  {
    const T3 = { users: [U(2, 'pres', 'Pat President'), U(5, 'member', 'Max Member')] };
    const L3 = loadApp(T3); const real = L3.app.locals.supabase;
    L3.app.locals.supabase = { from(n) { const b = real.from(n); const sel = b.select; b.select = (c, o) => (/removed_prev/.test(c || '') && !/role, removed_prev/.test(c || '') ? { limit: () => Promise.resolve({ data: null, error: { code: '42703', message: 'column users.removed_prev_role does not exist' } }) } : sel.call(b, c, o)); return b; } };
    r = await L3.call('POST', '/api/roster/remove', { user: { id: 2, role: 'pres', name: 'Pat President', email: 'p@x.com' }, body: { userId: 5, reason: 'Left the school' } });
    t('no 009 yet: Remove answers 503 naming 009_remove_members.sql and changes nothing', r.code === 503 && /009_remove_members\.sql/.test(r.json.error) && T3.users[1].role === 'member', r.json);
  }

  // ---- the page ----
  const page = require('fs').readFileSync(__dirname + '/public/index.html', 'utf8');
  t('page: Remove and Delete on roster rows, both with a confirm dialog; removed list with Restore', /data-act="kick"/.test(page) && /data-act="delmem"/.test(page) && /data-act="kickgo"/.test(page) && /data-act="delgo"/.test(page) && /data-act="unkick"/.test(page) && /This cannot be undone/.test(page));

  console.log(`\nremove: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });

const express = require('express');
const { requireAuth, requireRole } = require('./middleware');
const K = require('./lib');
const { audit } = require('./audit');

const router = express.Router();
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

// A volunteer asks the Co-Presidents to move them to Active.
router.post('/me/request-promotion', requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== 'volunteer') return bad(res, 'Only volunteers on the keeplist need to ask.', 403);
    const { error } = await req.app.locals.supabase.from('users').update({ promotion_requested: 1 }).eq('id', req.user.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Removing people. Presidents and admins can:
//  * remove someone from the club: they can no longer log in and drop out of rosters, sign-ups and divisions,
//    but their approved hours stay on record; Restore brings them back (needs 009_remove_members.sql);
//  * delete an account permanently, with its hours, sign-ups and posts (they must type the person's name).
// Nobody acts on their own account. Presidents and admins can only be removed or deleted by an admin.
// ---------------------------------------------------------------------------
const ROLE_NAME = { volunteer: 'Volunteer', member: 'Member', lead: 'Sector Head', pres: 'President', admin: 'Admin', removed: 'Removed' };
function refuse(actor, target) {
  if (!target) return [404, 'Member not found.'];
  if (target.id === actor.id) return [400, 'You cannot remove your own account.'];
  const protectedRole = ['pres', 'admin'].includes(target.role) || ['pres', 'admin'].includes(target.removed_prev_role);
  if (protectedRole && actor.role !== 'admin') return [403, `Only an admin can remove a ${ROLE_NAME[target.removed_prev_role || target.role]}.`];
  return null;
}
const reasonOf = body => String((body || {}).reason || '').trim().replace(/\s+/g, ' ');
const removeLimiter = require('express-rate-limit')({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many changes. Wait a minute.' } });

router.post('/roster/remove', requireAuth, requireRole('pres', 'admin'), removeLimiter, async (req, res, next) => {
  try {
    const id = K.toId((req.body || {}).userId), reason = reasonOf(req.body);
    if (!id) return bad(res, 'Invalid member.');
    if (reason.length < 3 || reason.length > 300) return bad(res, 'Give a short reason (3 to 300 characters). It goes in the audit log.');
    const sb = req.app.locals.supabase;
    if (!(await K.hasRemoveColumns(sb))) return bad(res, K.NEEDS_REMOVE, 503);
    const { data: target, error: fErr } = await sb.from('users').select('id, name, email, role, removed_prev_role').eq('id', id).maybeSingle();
    if (fErr) throw fErr;
    const no = refuse(req.user, target); if (no) return bad(res, no[1], no[0]);
    if (target.role === 'removed') return bad(res, `${target.name} is already removed.`, 409);
    const { error } = await sb.from('users').update({ role: 'removed', removed_prev_role: target.role, removed_at: new Date().toISOString(), removed_by: req.user.id, removed_reason: reason, promotion_requested: 0 }).eq('id', id);
    if (error) throw error;
    // off every active event's roster (past hours stay), and out of this term's divisions
    const active = (await K.fetchAll(() => sb.from('events').select('id').eq('is_active', 1).order('id'))).map(e => e.id);
    if (active.length) { const d = await sb.from('signups').delete().eq('user_id', id).in('event_id', active); if (d.error) throw d.error; }
    if (await K.hasV2Schema(sb)) { const t = await K.currentTerm(sb); if (t) { const d = await sb.from('division_members').delete().eq('user_id', id).eq('term_id', t.id); if (d.error) throw d.error; } }
    await audit(sb, req.user, 'member.remove', 'user', id, { name: target.name, email: target.email, role: target.role, reason });
    console.log(`[roster] ${req.user.email} removed ${target.email} (${target.role}) from the club`);
    res.json({ ok: true, name: target.name });
  } catch (err) { next(err); }
});

router.post('/roster/restore', requireAuth, requireRole('pres', 'admin'), removeLimiter, async (req, res, next) => {
  try {
    const id = K.toId((req.body || {}).userId);
    if (!id) return bad(res, 'Invalid member.');
    const sb = req.app.locals.supabase;
    if (!(await K.hasRemoveColumns(sb))) return bad(res, K.NEEDS_REMOVE, 503);
    const { data: target, error: fErr } = await sb.from('users').select('id, name, email, role, removed_prev_role').eq('id', id).maybeSingle();
    if (fErr) throw fErr;
    const no = refuse(req.user, target); if (no) return bad(res, no[1], no[0]);
    if (target.role !== 'removed') return bad(res, `${target.name} is not removed.`, 409);
    // officer posts are not handed back automatically (the seats may be filled now): they return as a member
    const prev = target.removed_prev_role;
    const role = ['volunteer', 'member'].includes(prev) ? prev : prev === 'admin' ? 'admin' : 'member';
    const { error } = await sb.from('users').update({ role, removed_prev_role: null, removed_at: null, removed_by: null, removed_reason: null }).eq('id', id).eq('role', 'removed');
    if (error) throw error;
    await audit(sb, req.user, 'member.restore', 'user', id, { name: target.name, email: target.email, role });
    res.json({ ok: true, name: target.name, role });
  } catch (err) { next(err); }
});

router.post('/roster/delete', requireAuth, requireRole('pres', 'admin'), removeLimiter, async (req, res, next) => {
  try {
    const id = K.toId((req.body || {}).userId), reason = reasonOf(req.body);
    if (!id) return bad(res, 'Invalid member.');
    if (reason.length < 3 || reason.length > 300) return bad(res, 'Give a short reason (3 to 300 characters). It goes in the audit log.');
    const sb = req.app.locals.supabase;
    const rm = await K.hasRemoveColumns(sb);
    const { data: target, error: fErr } = await sb.from('users').select('id, name, email, role' + (rm ? ', removed_prev_role' : '')).eq('id', id).maybeSingle();
    if (fErr) throw fErr;
    const no = refuse(req.user, target); if (no) return bad(res, no[1], no[0]);
    const typed = String((req.body || {}).confirmName || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (typed !== String(target.name).trim().replace(/\s+/g, ' ').toLowerCase()) return bad(res, `Type ${target.name} exactly to confirm.`);
    const { error } = await sb.from('users').delete().eq('id', id);
    if (error) {
      if (error.code === '23503') return bad(res, `${target.name} is linked to records the club must keep (for example treasury entries or events they created), so the account cannot be deleted. Use Remove from club instead.`, 409);
      throw error;
    }
    await audit(sb, req.user, 'member.delete', 'user', id, { name: target.name, email: target.email, role: target.removed_prev_role || target.role, reason });
    console.log(`[roster] ${req.user.email} deleted the account of ${target.email}`);
    res.json({ ok: true, name: target.name });
  } catch (err) { next(err); }
});

// Co-Presidents move a volunteer up to member. (All other role changes stay with admins.)
router.post('/roster/promote', requireAuth, requireRole('pres', 'admin'), async (req, res, next) => {
  try {
    const id = K.toId((req.body || {}).userId);
    if (!id) return bad(res, 'Invalid member.');
    const sb = req.app.locals.supabase;
    const { data: target, error: fErr } = await sb.from('users').select('id, email, role').eq('id', id).maybeSingle();
    if (fErr) throw fErr;
    if (!target) return bad(res, 'Member not found.', 404);
    if (target.role !== 'volunteer') return bad(res, 'That person is already a member.', 409);
    const now = new Date().toISOString();
    const { error } = await sb.from('users').update({ role: 'member', promotion_requested: 0, demoted_at: null, demotion_reason: null, attendance_reset_at: now }).eq('id', id).eq('role', 'volunteer');
    if (error) throw error;
    // their standby slots do not carry over: as a member they sign up for events normally
    const del = await sb.from('signups').delete().eq('user_id', id).eq('is_volunteer', 1);
    if (del.error) throw del.error;
    await audit(sb, req.user, 'member.promote', 'user', id, { name: target.email });
    console.log(`[roster] ${req.user.email} promoted ${target.email} to member`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// My check-in badge: a code for the officer's scanner, valid for this 30-second window (and the one before)
// ---------------------------------------------------------------------------
router.get('/badge', requireAuth, (req, res) => {
  const u = req.user;
  if (u.role === 'volunteer') return bad(res, 'Check-in badges unlock when you are promoted to Active.', 403);
  if (u.role === 'admin') return bad(res, 'Admin accounts are not club members, so they do not check in.', 403);
  res.set('Cache-Control', 'no-store');
  res.json({ token: K.badgeToken(u.id), expiresIn: K.qrSecondsLeft() });
});

// ---------------------------------------------------------------------------
// Certificate data: yourself, or anyone if you are a Co-President / admin
// ---------------------------------------------------------------------------
router.get('/certificate/:id', requireAuth, async (req, res, next) => {
  try {
    const id = K.toId(req.params.id), u = req.user;
    if (!id) return bad(res, 'Invalid member.');
    if (id !== u.id && !K.isStaff(u)) return bad(res, 'You can only open your own certificate.', 403);
    const sb = req.app.locals.supabase;
    const { data: m, error } = await sb.from('users').select('id, name, role, sector').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!m) return bad(res, 'Member not found.', 404);

    const g = await K.hasGrantColumns(sb);
    const [logs, events, signers] = await Promise.all([
      K.fetchAll(() => sb.from('hour_logs').select('id, event_id, hours, overtime_hours, overtime_status, created_at' + (g ? ', grant_scope, grant_reason' : '')).eq('user_id', id).eq('status', 'approved').order('id')),
      K.fetchAll(() => sb.from('events').select('id, title, type').order('id')),
      sb.from('users').select('name').eq('role', 'pres').order('id').limit(2),
    ]);
    if (signers.error) throw signers.error;
    const ev = new Map(events.map(e => [e.id, e]));
    const t = K.hoursByUser(logs.map(l => ({ ...l, user_id: id })), new Map(events.map(e => [e.id, e.type]))).get(id) || { in: 0, out: 0 };
    const projects = [];
    for (const l of [...logs].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))) {
      const title = l.event_id == null ? l.grant_reason : ev.get(l.event_id) && ev.get(l.event_id).title;
      if (title && !projects.includes(title)) projects.push(title);
      if (projects.length === 4) break;
    }
    res.set('Cache-Control', 'no-store');
    res.json({ name: m.name, role: m.role, sector: m.sector, in: K.round2(t.in), out: K.round2(t.out), projects, signers: signers.data.map(s => s.name) });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Rotary report: CSV of members and verified hours
// ---------------------------------------------------------------------------
const csvCell = v => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheets from running a name as a formula
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const STATUS_OF = { volunteer: 'keep', member: 'active', pres: 'active', lead: 'lead' };

router.get('/export', requireAuth, requireRole('pres', 'admin'), async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase;
    const sector = K.SECTORS.includes(req.query.sector) ? req.query.sector : 'all';
    const status = ['active', 'lead', 'keep'].includes(req.query.status) ? req.query.status : 'all';

    const g = await K.hasGrantColumns(sb);
    const [users, events, approved] = await Promise.all([
      K.fetchAll(() => sb.from('users').select('id, name, role, sector').order('id')),
      K.fetchAll(() => sb.from('events').select('id, type').order('id')),
      K.fetchAll(() => sb.from('hour_logs').select('id, user_id, event_id, hours, overtime_hours, overtime_status' + (g ? ', grant_scope' : '')).eq('status', 'approved').order('id')),
    ]);
    const totals = K.hoursByUser(approved, new Map(events.map(e => [e.id, e.type])));

    const rows = users
      .filter(m => m.role !== 'admin') // admin accounts are not club members
      .filter(m => (sector === 'all' || m.sector === sector) && (status === 'all' || STATUS_OF[m.role] === status))
      .map(m => {
        const t = totals.get(m.id) || { in: 0, out: 0 }, total = t.in + t.out;
        return [m.id, m.name, STATUS_OF[m.role], m.sector || '', K.round2(t.in), K.round2(t.out), K.round2(total), 'L' + (K.lvl(total) + 1)];
      });
    const csv = [['id', 'name', 'status', 'sector', 'in_school_hrs', 'out_of_school_hrs', 'total_hrs', 'level'], ...rows]
      .map(r => r.map(csvCell).join(',')).join('\n');

    res.set('Cache-Control', 'no-store');
    if (req.query.download) res.set('Content-Disposition', `attachment; filename="interact-hours-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.type('text/csv').send(csv);
  } catch (err) { next(err); }
});

module.exports = router;

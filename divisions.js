const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth } = require('./middleware');
const K = require('./lib');
const { audit } = require('./audit');

// Division hubs (club v2). Divisions are the four sectors; membership is per academic term.
const router = express.Router();
router.use('/divisions', requireAuth, K.requireV2);

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const CAN_JOIN = ['member', 'lead', 'pres'];                 // volunteers join once promoted; admins are not members

async function termOr409(sb, res) {
  const term = await K.currentTerm(sb);
  if (!term) { bad(res, 'No academic term is open yet. A President can open one.', 409); return null; }
  if (term.archived) { bad(res, 'This term is archived and read-only.', 409); return null; }
  return term;
}
async function membersOf(sb, termId) {
  return K.fetchAll(() => sb.from('division_members').select('id, division_key, user_id, role').eq('term_id', termId).order('id'));
}
// Leads of a division this term; Presidents manage every division.
const isLeadOf = (rows, u, key) => rows.some(m => m.division_key === key && m.user_id === u.id && m.role === 'lead');
const canManage = (rows, u, key) => u.role === 'pres' || u.role === 'admin' || isLeadOf(rows, u, key);
const inTerm = (row, term) => row.term_id == null || row.term_id === term.id;   // rows from before 007 count as current

// ---------------------------------------------------------------------------
// All four hubs: leads, members, this term's approved hours, active tasks, my place
// ---------------------------------------------------------------------------
router.get('/divisions', async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase, u = req.user;
    const term = await K.currentTerm(sb);
    const [divs, users] = await Promise.all([
      K.fetchAll(() => sb.from('divisions').select('key, name, name_mn, blurb, sort').order('sort')),
      K.fetchAll(() => sb.from('users').select('id, name, role').order('id')),
    ]);
    if (!term) return res.json({ term: null, divisions: divs.map(d => ({ ...d, leads: [], members: [], hours: 0, tasks: [], mine: null })) });
    const [rows, events, logs, tasks] = await Promise.all([
      membersOf(sb, term.id),
      K.fetchAll(() => sb.from('events').select('id, sector').order('id')),
      K.fetchAll(() => sb.from('hour_logs').select('id, event_id, task_id, hours, overtime_hours, overtime_status, term_id').eq('status', 'approved').order('id')),
      K.fetchAll(() => sb.from('volunteer_tasks').select('id, division_key, title, hours, approval_mode, event_id, is_active, term_id').eq('is_active', true).order('id')),
    ]);
    const name = new Map(users.map(x => [x.id, x.name]));
    const sectorOf = new Map(events.map(e => [e.id, e.sector]));
    const taskDiv = new Map(tasks.map(x => [x.id, x.division_key]));
    const hours = Object.fromEntries(divs.map(d => [d.key, 0]));
    for (const l of logs) {
      if (!inTerm(l, term)) continue;
      const key = l.task_id != null && taskDiv.has(l.task_id) ? taskDiv.get(l.task_id) : sectorOf.get(l.event_id);
      if (key in hours) hours[key] += K.logHours(l);
    }
    res.set('Cache-Control', 'no-store');
    res.json({
      term,
      divisions: divs.map(d => {
        const mine = rows.filter(m => m.division_key === d.key);
        const me = mine.find(m => m.user_id === u.id);
        return {
          ...d,
          leads: mine.filter(m => m.role === 'lead').map(m => ({ id: m.user_id, name: name.get(m.user_id) || 'Former member' })),
          members: mine.map(m => ({ id: m.user_id, name: name.get(m.user_id) || 'Former member', role: m.role })),
          hours: K.round2(hours[d.key]),
          tasks: tasks.filter(x => x.division_key === d.key && inTerm(x, term)).map(x => ({ id: x.id, title: x.title, hours: x.hours, mode: x.approval_mode, eventId: x.event_id })),
          mine: me ? me.role : null,
          canManage: canManage(rows, u, d.key),
        };
      }),
    });
  } catch (err) { next(err); }
});

const joinLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many changes. Wait a minute.' } });
const divKey = req => (K.SECTORS.includes(req.params.key) ? req.params.key : null);

router.post('/divisions/:key/join', joinLimiter, async (req, res, next) => {
  try {
    const key = divKey(req), u = req.user, sb = req.app.locals.supabase;
    if (!key) return bad(res, 'Unknown division.', 404);
    if (!CAN_JOIN.includes(u.role)) return bad(res, u.role === 'volunteer' ? 'Divisions open up when the Co-Presidents promote you to Member.' : 'Admin accounts are not club members.', 403);
    const term = await termOr409(sb, res); if (!term) return;
    const { error } = await sb.from('division_members').insert({ division_key: key, user_id: u.id, term_id: term.id, role: 'member' });
    if (error) { if (error.code === '23505') return bad(res, `You are already in ${K.DIVISION_NAME[key]}.`, 409); throw error; }
    res.status(201).json({ ok: true, division: key, name: K.DIVISION_NAME[key] });
  } catch (err) { next(err); }
});

router.post('/divisions/:key/leave', joinLimiter, async (req, res, next) => {
  try {
    const key = divKey(req), u = req.user, sb = req.app.locals.supabase;
    if (!key) return bad(res, 'Unknown division.', 404);
    const term = await termOr409(sb, res); if (!term) return;
    const rows = await membersOf(sb, term.id);
    const me = rows.find(m => m.division_key === key && m.user_id === u.id);
    if (!me) return bad(res, `You are not in ${K.DIVISION_NAME[key]}.`, 409);
    if (me.role === 'lead') return bad(res, 'A Division Lead cannot leave. Ask a President to hand the division to someone else first.', 409);
    const { error } = await sb.from('division_members').delete().eq('id', me.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Officers: add or remove a member; Presidents also make or unmake leads.
router.post('/divisions/:key/members', joinLimiter, async (req, res, next) => {
  try {
    const key = divKey(req), u = req.user, sb = req.app.locals.supabase, b = req.body || {};
    if (!key) return bad(res, 'Unknown division.', 404);
    const action = String(b.action || '');
    if (!['add', 'remove', 'lead', 'member'].includes(action)) return bad(res, "Action must be 'add', 'remove', 'lead' or 'member'.");
    const userId = K.toId(b.userId);
    if (!userId) return bad(res, 'Choose a member.');
    const term = await termOr409(sb, res); if (!term) return;
    const rows = await membersOf(sb, term.id);
    if (!canManage(rows, u, key)) return bad(res, 'Only this division\'s lead or a President can change its members.', 403);
    if ((action === 'lead' || action === 'member') && !['pres', 'admin'].includes(u.role)) return bad(res, 'Only a President can appoint or stand down a Division Lead.', 403);
    const { data: target, error: tErr } = await sb.from('users').select('id, name, role').eq('id', userId).maybeSingle();
    if (tErr) throw tErr;
    if (!target) return bad(res, 'Member not found.', 404);
    const row = rows.find(m => m.division_key === key && m.user_id === userId);
    if (action === 'add') {
      if (!CAN_JOIN.includes(target.role)) return bad(res, `${target.name} cannot join a division (${target.role === 'volunteer' ? 'still on the keeplist' : 'admin account'}).`, 409);
      if (row) return bad(res, `${target.name} is already in ${K.DIVISION_NAME[key]}.`, 409);
      const { error } = await sb.from('division_members').insert({ division_key: key, user_id: userId, term_id: term.id, role: 'member' });
      if (error) throw error;
    } else {
      if (!row) return bad(res, `${target.name} is not in ${K.DIVISION_NAME[key]}.`, 409);
      if (action === 'remove') {
        if (row.role === 'lead' && !['pres', 'admin'].includes(u.role)) return bad(res, 'Only a President can remove a Division Lead.', 403);
        const { error } = await sb.from('division_members').delete().eq('id', row.id);
        if (error) throw error;
      } else {
        const { error } = await sb.from('division_members').update({ role: action }).eq('id', row.id);
        if (error) throw error;
      }
    }
    await audit(sb, u, 'division.' + action, 'user', userId, { division: key, name: target.name });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;

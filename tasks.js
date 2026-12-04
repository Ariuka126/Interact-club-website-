const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth } = require('./middleware');
const K = require('./lib');
const { audit } = require('./audit');

// Volunteer tasks with anti-cheat check-in (club v2).
// A task belongs to an event and a division ("Stage Setup - 2.0 h"). The officer's screen shows a code that
// changes every 45 s (QR + 6-digit PIN); a member scans or types it to log the task's hours. Hours go into
// hour_logs (day = 1000 + task id, so they never clash with the event's own check-in days) and wait for the
// Sector Head unless the task is set to auto-approve. Scans that sat in a phone's offline queue are accepted
// up to 20 minutes late but always wait for review.
const router = express.Router();
router.use('/tasks', requireAuth, K.requireV2);

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const TASK_COLS = 'id, event_id, division_key, term_id, title, hours, approval_mode, capacity, is_active, created_by, created_at';
const DAY_BASE = 1000;

async function loadTask(sb, id) {
  const { data, error } = await sb.from('volunteer_tasks').select(TASK_COLS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}
async function loadEvent(sb, id) {
  const { data, error } = await sb.from('events').select('id, title, sector, type, is_active').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}
// Division Leads (this term) run their division's tasks; Presidents and admins run all.
async function canRunDivision(sb, u, key, term) {
  if (['pres', 'admin'].includes(u.role)) return true;
  if (u.role === 'lead' && u.sector === key) return true;
  if (!term) return false;
  const { count, error } = await sb.from('division_members').select('id', { count: 'exact', head: true })
    .eq('division_key', key).eq('user_id', u.id).eq('term_id', term.id).eq('role', 'lead');
  if (error) throw error;
  return !!count;
}

// ---------------------------------------------------------------------------
// List: tasks of one event (or all active ones), with my check-in and how many are in
// ---------------------------------------------------------------------------
router.get('/tasks', async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase, u = req.user, eventId = K.toId(req.query.eventId);
    const tasks = await K.fetchAll(() => {
      const q = sb.from('volunteer_tasks').select(TASK_COLS);
      return (eventId ? q.eq('event_id', eventId) : q.eq('is_active', true)).order('id');
    });
    const ids = tasks.map(x => x.id);
    const checks = ids.length ? await K.inBatches(ids, x => sb.from('task_checkins').select('task_id, user_id, offline').in('task_id', x)) : [];
    const term = await K.currentTerm(sb);
    const manage = {};
    for (const key of [...new Set(tasks.map(x => x.division_key))]) manage[key] = await canRunDivision(sb, u, key, term);
    res.set('Cache-Control', 'no-store');
    res.json({ tasks: tasks.map(x => ({
      id: x.id, eventId: x.event_id, division: x.division_key, title: x.title, hours: x.hours, mode: x.approval_mode,
      capacity: x.capacity, active: !!x.is_active, checkedIn: checks.filter(c => c.task_id === x.id).length,
      mine: checks.some(c => c.task_id === x.id && c.user_id === u.id), canManage: !!manage[x.division_key],
    })) });
  } catch (err) { next(err); }
});

router.post('/tasks', async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase, u = req.user, b = req.body || {};
    const eventId = K.toId(b.eventId);
    if (!eventId) return bad(res, 'Choose the event this task belongs to.');
    const ev = await loadEvent(sb, eventId);
    if (!ev) return bad(res, 'Event not found.', 404);
    const division = b.division == null || b.division === '' ? ev.sector : b.division;
    if (!K.SECTORS.includes(division)) return bad(res, 'Choose a division.');
    const title = K.str(b.title, 2, 80);
    if (!title) return bad(res, 'Name the task (2 to 80 characters), e.g. Stage Setup.');
    const hours = K.num(b.hours, 0.25, 12);
    if (hours === null || !Number.isInteger(hours * 4)) return bad(res, 'Hours must be 0.25 to 12, in quarter hours.');
    const mode = b.approvalMode == null || b.approvalMode === '' ? 'pending' : b.approvalMode;
    if (!['pending', 'auto'].includes(mode)) return bad(res, "Approval must be 'pending' or 'auto'.");
    let capacity = null;
    if (b.capacity != null && b.capacity !== '') { capacity = K.int(b.capacity, 1, 500); if (capacity === null) return bad(res, 'Capacity must be 1 to 500 (or empty for no limit).'); }
    const term = await K.currentTerm(sb);
    if (!term || term.archived) return bad(res, 'No open term. A President can open one.', 409);
    if (!(await canRunDivision(sb, u, division, term))) return bad(res, 'Only that division\'s lead or a President can create its tasks.', 403);
    const { data, error } = await sb.from('volunteer_tasks').insert({
      event_id: eventId, division_key: division, term_id: term.id, title, hours, approval_mode: mode, capacity, is_active: true, created_by: u.id,
    }).select(TASK_COLS).maybeSingle();
    if (error) throw error;
    await audit(sb, u, 'task.create', 'volunteer_task', data.id, { title, hours, mode, eventId, division });
    res.status(201).json({ task: { id: data.id, title, hours, mode, division, eventId, capacity, active: true } });
  } catch (err) { next(err); }
});

router.patch('/tasks/:id', async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase, u = req.user, task = await loadTask(sb, K.toId(req.params.id));
    if (!task) return bad(res, 'Task not found.', 404);
    if (!(await canRunDivision(sb, u, task.division_key, await K.currentTerm(sb)))) return bad(res, 'Only that division\'s lead or a President can change it.', 403);
    if (typeof (req.body || {}).active !== 'boolean') return bad(res, 'Send active: true or false.');
    const { error } = await sb.from('volunteer_tasks').update({ is_active: req.body.active }).eq('id', task.id);
    if (error) throw error;
    res.json({ ok: true, active: req.body.active });
  } catch (err) { next(err); }
});

// The officer's live code: QR text + 6-digit PIN for the current 45 s window
router.get('/tasks/:id/token', async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase, u = req.user, task = await loadTask(sb, K.toId(req.params.id));
    if (!task) return bad(res, 'Task not found.', 404);
    if (!(await canRunDivision(sb, u, task.division_key, await K.currentTerm(sb)))) return bad(res, 'Only that division\'s lead or a President can show its code.', 403);
    if (!task.is_active) return bad(res, 'This task is closed. Reopen it to show its code.', 409);
    const win = K.taskWindow();
    res.set('Cache-Control', 'no-store');
    res.json({ code: K.taskToken(task.id), pin: K.taskPin(task.id, win), expiresIn: K.taskSecondsLeft(), title: task.title, hours: task.hours, mode: task.approval_mode });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Member check-in: { code } from the QR, or { pin } typed (optionally { taskId }); { queued, scannedAt }
// when the phone kept the scan while offline.
// ---------------------------------------------------------------------------
const checkinLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Wait a minute.' } });
router.post('/tasks/checkin', checkinLimiter, async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase, u = req.user, b = req.body || {};
    const queued = b.queued === true, now = Date.now();
    if (!['member', 'lead', 'pres'].includes(u.role)) return bad(res, u.role === 'volunteer' ? 'Task check-in unlocks when you are promoted to Member.' : 'Admin accounts are not club members.', 403);
    let taskId = null, win = null, method = 'qr';
    if (b.code != null) {
      const p = K.taskTokenParse(b.code);
      if (!p) return bad(res, 'That is not a valid task code.');
      taskId = p.taskId; win = p.win;
    } else if (b.pin != null) {
      const pin = String(b.pin).trim();
      if (!/^\d{6}$/.test(pin)) return bad(res, 'A task PIN is 6 digits.');
      method = 'pin';
      const w = K.taskWindow(now), wins = queued ? Array.from({ length: Math.ceil(20 * 60000 / K.TASK_WINDOW_MS) + 2 }, (_, i) => w - i) : [w, w - 1];
      const candidates = K.toId(b.taskId) ? [await loadTask(sb, K.toId(b.taskId))].filter(Boolean)
        : await K.fetchAll(() => sb.from('volunteer_tasks').select(TASK_COLS).eq('is_active', true).order('id'));
      for (const c of candidates) { const hit = wins.find(x => K.taskPin(c.id, x) === pin); if (hit != null) { taskId = c.id; win = hit; break; } }
      if (!taskId) return bad(res, 'Wrong or expired PIN. Ask the officer for the one on screen now.');
    } else return bad(res, 'Scan the task code or type its PIN.');
    if (!K.taskWindowOk(win, { queued, now })) {
      return bad(res, queued ? 'This scan was saved more than 20 minutes ago. Ask your Division Lead to log it for you.' : 'That code has expired (they change every 45 seconds). Scan the one on screen now.');
    }
    const task = await loadTask(sb, taskId);
    if (!task) return bad(res, 'Task not found.', 404);
    if (!task.is_active) return bad(res, `${task.title} is closed.`, 409);
    const term = await K.currentTerm(sb);
    if (!term || term.archived || (task.term_id != null && task.term_id !== term.id)) return bad(res, 'This task belongs to a closed term.', 409);
    const ev = await loadEvent(sb, task.event_id);
    if (!ev) return bad(res, 'This task\'s event no longer exists.', 404);
    const { data: prev, error: pErr } = await sb.from('task_checkins').select('id').eq('task_id', task.id).eq('user_id', u.id).maybeSingle();
    if (pErr) throw pErr;
    if (prev) return res.status(409).json({ error: `You are already checked into ${task.title}.`, duplicate: true, title: task.title });
    if (task.capacity) {
      const { count, error: cErr } = await sb.from('task_checkins').select('id', { count: 'exact', head: true }).eq('task_id', task.id);
      if (cErr) throw cErr;
      if (count >= task.capacity) return bad(res, `${task.title} already has its ${task.capacity} volunteers.`, 409);
    }
    const auto = task.approval_mode === 'auto' && !queued;           // offline scans always wait for a person
    const nowIso = new Date(now).toISOString();
    const { data: log, error: lErr } = await sb.from('hour_logs').insert({
      user_id: u.id, event_id: task.event_id, hours: task.hours, day: DAY_BASE + task.id, status: auto ? 'approved' : 'pending',
      flagged: 0, reviewed_by: null, reviewed_at: auto ? nowIso : null, grant_type: 'task_checkin', task_id: task.id, term_id: term.id,
    }).select('id').maybeSingle();
    if (lErr) { if (lErr.code === '23505') return res.status(409).json({ error: `You are already checked into ${task.title}.`, duplicate: true }); throw lErr; }
    const scannedAt = b.scannedAt && !Number.isNaN(Date.parse(b.scannedAt)) ? new Date(b.scannedAt).toISOString() : nowIso;
    const { error: kErr } = await sb.from('task_checkins').insert({
      task_id: task.id, user_id: u.id, hour_log_id: log.id, method: queued ? 'offline_qr' : method, token_window: win, scanned_at: scannedAt, offline: queued,
    });
    if (kErr) { if (kErr.code === '23505') return res.status(409).json({ error: `You are already checked into ${task.title}.`, duplicate: true }); throw kErr; }
    res.status(201).json({ ok: true, task: { id: task.id, title: task.title, hours: task.hours, event: ev.title }, status: auto ? 'approved' : 'pending', offline: queued });
  } catch (err) { next(err); }
});

module.exports = router;

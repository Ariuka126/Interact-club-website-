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

// ---------------------------------------------------------------------------
// Division chat. Messages are saved first, then pushed to everyone watching that division over
// Server-Sent Events. One in-process hub: fine for the single Render instance (needs a shared bus at 2+).
// ---------------------------------------------------------------------------
const hub = {
  rooms: new Map(),                                  // division key -> Set of clients ({ write })
  add(key, c) { (this.rooms.get(key) || this.rooms.set(key, new Set()).get(key)).add(c); },
  remove(key, c) { const s = this.rooms.get(key); if (s) { s.delete(c); if (!s.size) this.rooms.delete(key); } },
  send(key, event, data, id) {
    const frame = (id != null ? `id: ${id}\n` : '') + `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.rooms.get(key) || []) { try { c.write(frame); } catch { this.remove(key, c); } }
  },
};

const ROLE_BADGE = { pres: 'President', admin: 'Admin' };
async function chatAccess(req, res) {
  const key = divKey(req), u = req.user, sb = req.app.locals.supabase;
  if (!key) { bad(res, 'Unknown division.', 404); return null; }
  const term = await K.currentTerm(sb);
  if (!term) { bad(res, 'No academic term is open yet.', 409); return null; }
  const rows = await membersOf(sb, term.id);
  const mine = rows.find(m => m.division_key === key && m.user_id === u.id);
  const manage = canManage(rows, u, key);
  if (!mine && !manage) { bad(res, `Join ${K.DIVISION_NAME[key]} to read its chat.`, 403); return null; }
  return { key, term, rows, manage, sb, u };
}
async function shape(sb, rows, key, msgs) {
  const ids = [...new Set(msgs.map(m => m.user_id).filter(Boolean))];
  const users = ids.length ? await K.inBatches(ids, x => sb.from('users').select('id, name, role').in('id', x)) : [];
  const by = new Map(users.map(x => [x.id, x]));
  return msgs.map(m => {
    const s = by.get(m.user_id);
    const lead = rows.some(r => r.division_key === key && r.user_id === m.user_id && r.role === 'lead');
    return {
      id: m.id, at: m.created_at, pinned: !!m.pinned && !m.deleted_at, deleted: !!m.deleted_at,
      body: m.deleted_at ? null : m.body,
      from: s ? { id: s.id, name: s.name, badge: ROLE_BADGE[s.role] || (lead ? 'Division Lead' : 'Member') } : { id: null, name: 'Former member', badge: '' },
    };
  });
}
const MSG_COLS = 'id, division_key, user_id, body, pinned, deleted_at, created_at';

router.get('/divisions/:key/messages', async (req, res, next) => {
  try {
    const a = await chatAccess(req, res); if (!a) return;
    const before = K.toId(req.query.before);
    let q = a.sb.from('division_messages').select(MSG_COLS).eq('division_key', a.key);
    if (before) q = q.lt('id', before);
    const { data, error } = await q.order('id', { ascending: false }).limit(50);
    if (error) throw error;
    const { data: pins, error: pErr } = await a.sb.from('division_messages').select(MSG_COLS).eq('division_key', a.key).eq('pinned', true).is('deleted_at', null).order('id', { ascending: false }).limit(5);
    if (pErr) throw pErr;
    res.set('Cache-Control', 'no-store');
    res.json({ messages: await shape(a.sb, a.rows, a.key, data.slice().reverse()), pinned: await shape(a.sb, a.rows, a.key, pins), more: data.length === 50, canModerate: a.manage });
  } catch (err) { next(err); }
});

const chatLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'You are sending messages too fast. Wait a moment.' } });
router.post('/divisions/:key/messages', chatLimiter, async (req, res, next) => {
  try {
    const a = await chatAccess(req, res); if (!a) return;
    if (a.term.archived) return bad(res, 'This term is archived and read-only.', 409);
    const body = typeof (req.body || {}).body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 1000) return bad(res, 'Write a message (up to 1000 characters).');
    const { data, error } = await a.sb.from('division_messages').insert({ division_key: a.key, user_id: a.u.id, body, pinned: false }).select(MSG_COLS).maybeSingle();
    if (error) throw error;
    const [msg] = await shape(a.sb, a.rows, a.key, [data]);
    hub.send(a.key, 'message', msg, msg.id);
    res.status(201).json({ message: msg });
  } catch (err) { next(err); }
});

async function moderate(req, res, next, change) {
  try {
    const a = await chatAccess(req, res); if (!a) return;
    const id = K.toId(req.params.id);
    const { data: m, error } = await a.sb.from('division_messages').select(MSG_COLS).eq('id', id).eq('division_key', a.key).maybeSingle();
    if (error) throw error;
    if (!m || m.deleted_at) return bad(res, 'Message not found.', 404);
    const own = m.user_id === a.u.id;
    if (!(a.manage || (change === 'delete' && own))) return bad(res, 'Only a Division Lead or a President can do that.', 403);
    const upd = change === 'delete' ? { deleted_at: new Date().toISOString(), deleted_by: a.u.id, pinned: false } : { pinned: change === 'pin' };
    const { data: after, error: uErr } = await a.sb.from('division_messages').update(upd).eq('id', id).select(MSG_COLS).maybeSingle();
    if (uErr) throw uErr;
    if (change === 'delete' && !own) await audit(a.sb, a.u, 'chat.delete', 'division_message', id, { division: a.key, author: m.user_id });
    const [msg] = await shape(a.sb, a.rows, a.key, [after]);
    hub.send(a.key, 'update', msg);
    res.json({ message: msg });
  } catch (err) { next(err); }
}
router.post('/divisions/:key/messages/:id/pin', (req, res, next) => moderate(req, res, next, (req.body || {}).pinned === false ? 'unpin' : 'pin'));
router.delete('/divisions/:key/messages/:id', (req, res, next) => moderate(req, res, next, 'delete'));

// I have read up to message <lastId> (drives the unread badges)
router.post('/divisions/:key/read', async (req, res, next) => {
  try {
    const a = await chatAccess(req, res); if (!a) return;
    const lastId = Number((req.body || {}).lastId);
    if (!Number.isInteger(lastId) || lastId < 0) return bad(res, 'Invalid message id.');
    const { data: cur, error } = await a.sb.from('division_reads').select('last_read_id').eq('user_id', a.u.id).eq('division_key', a.key).maybeSingle();
    if (error) throw error;
    if (!cur) { const r = await a.sb.from('division_reads').insert({ user_id: a.u.id, division_key: a.key, last_read_id: lastId }); if (r.error) throw r.error; }
    else if (lastId > cur.last_read_id) { const r = await a.sb.from('division_reads').update({ last_read_id: lastId }).eq('user_id', a.u.id).eq('division_key', a.key); if (r.error) throw r.error; }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Live stream: catch up after Last-Event-ID, then push new/changed messages; heartbeat keeps proxies open.
router.get('/divisions/:key/stream', async (req, res, next) => {
  try {
    const a = await chatAccess(req, res); if (!a) return;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    if (res.flushHeaders) res.flushHeaders();
    res.write('retry: 3000\n\n');
    const since = K.toId(req.get && req.get('Last-Event-ID'));
    if (since) {
      const { data, error } = await a.sb.from('division_messages').select(MSG_COLS).eq('division_key', a.key).gt('id', since).order('id').limit(100);
      if (!error) for (const m of await shape(a.sb, a.rows, a.key, data)) res.write(`id: ${m.id}\nevent: message\ndata: ${JSON.stringify(m)}\n\n`);
    }
    const client = { write: s => res.write(s) };
    hub.add(a.key, client);
    const beat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 25000);
    req.on('close', () => { clearInterval(beat); hub.remove(a.key, client); });
  } catch (err) { next(err); }
});

// unread counts for the divisions I belong to (sidebar and bottom-bar badges)
async function unreadFor(sb, u, termId) {
  const mine = await K.fetchAll(() => sb.from('division_members').select('division_key').eq('user_id', u.id).eq('term_id', termId).order('id'));
  const reads = await K.fetchAll(() => sb.from('division_reads').select('division_key, last_read_id').eq('user_id', u.id).order('division_key'));
  const last = new Map(reads.map(r => [r.division_key, r.last_read_id]));
  const out = {};
  for (const { division_key: k } of mine) {
    const { count, error } = await sb.from('division_messages').select('id', { count: 'exact', head: true })
      .eq('division_key', k).gt('id', last.get(k) || 0).is('deleted_at', null).neq('user_id', u.id);
    if (error) throw error;
    out[k] = count || 0;
  }
  return out;
}

module.exports = router;
module.exports.hub = hub;
module.exports.unreadFor = unreadFor;

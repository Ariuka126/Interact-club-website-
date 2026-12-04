const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { requireAuth } = require('./middleware');
const K = require('./lib');

// Member pass + friends (club v2). Profiles shown to other members are deliberately small:
// name, divisions this term, level band. Never email, never hour totals.
const router = express.Router();
for (const p of ['/me/pass', '/members/lookup', '/friends']) router.use(p, requireAuth, K.requireV2);

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';           // no I, O, 0, 1: easy to read out loud
const newCode = () => Array.from(crypto.randomBytes(6), b => ALPHABET[b % ALPHABET.length]).join('');
const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const lookupLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many lookups. Wait a minute.' } });

async function myCode(sb, u) {
  const { data, error } = await sb.from('users').select('friend_code').eq('id', u.id).maybeSingle();
  if (error) throw error;
  if (data && data.friend_code) return data.friend_code;
  for (let i = 0; i < 6; i++) {                                // a clash is rare; retry with a fresh code
    const code = newCode();
    const { count } = await sb.from('users').select('id', { count: 'exact', head: true }).eq('friend_code', code);
    if (count) continue;
    const { error: uErr } = await sb.from('users').update({ friend_code: code }).eq('id', u.id).is('friend_code', null);
    if (!uErr) { const again = await sb.from('users').select('friend_code').eq('id', u.id).maybeSingle(); if (again.data && again.data.friend_code) return again.data.friend_code; }
    else if (uErr.code !== '23505') throw uErr;
  }
  throw new Error('Could not create a friend code. Try again.');
}

// all friendship rows that involve me (two simple queries: no OR filter needed)
async function myRows(sb, uid) {
  const [a, b] = await Promise.all([
    K.fetchAll(() => sb.from('friendships').select('id, requester_id, addressee_id, status, created_at').eq('requester_id', uid).order('id')),
    K.fetchAll(() => sb.from('friendships').select('id, requester_id, addressee_id, status, created_at').eq('addressee_id', uid).order('id')),
  ]);
  return [...a, ...b];
}
const other = (row, uid) => (row.requester_id === uid ? row.addressee_id : row.requester_id);
function relation(rows, me, them) {
  const r = rows.find(x => other(x, me) === them);
  if (!r || r.status === 'declined') return { state: 'none', id: r ? r.id : null };
  if (r.status === 'accepted') return { state: 'friends', id: r.id };
  return { state: r.requester_id === me ? 'requested' : 'incoming', id: r.id };
}
async function profiles(sb, ids) {
  if (!ids.length) return new Map();
  const term = await K.currentTerm(sb);
  const [users, divs, logs] = await Promise.all([
    K.inBatches(ids, x => sb.from('users').select('id, name, role').in('id', x)),
    term ? K.inBatches(ids, x => sb.from('division_members').select('user_id, division_key').eq('term_id', term.id).in('user_id', x)) : [],
    K.inBatches(ids, x => sb.from('hour_logs').select('user_id, hours, overtime_hours, overtime_status').eq('status', 'approved').in('user_id', x)),
  ]);
  const hrs = new Map();
  for (const l of logs) hrs.set(l.user_id, (hrs.get(l.user_id) || 0) + K.logHours(l));
  return new Map(users.map(u => [u.id, {
    id: u.id, name: u.name,
    divisions: divs.filter(d => d.user_id === u.id).map(d => K.DIVISION_NAME[d.division_key] || d.division_key),
    level: 'L' + (K.lvl(hrs.get(u.id) || 0) + 1),
  }]));
}

router.get('/me/pass', async (req, res, next) => {
  try {
    const u = req.user, sb = req.app.locals.supabase;
    if (u.role === 'admin') return bad(res, 'Admin accounts are not club members.', 403);
    res.set('Cache-Control', 'no-store');
    res.json({ code: await myCode(sb, u), badge: u.role === 'volunteer' ? null : K.badgeToken(u.id), expiresIn: K.qrSecondsLeft() });
  } catch (err) { next(err); }
});

// Scan a member's pass (live badge) or type their 6-character code -> mini profile + where we stand
router.get('/members/lookup', lookupLimiter, async (req, res, next) => {
  try {
    const u = req.user, sb = req.app.locals.supabase;
    let id = null;
    if (req.query.badge) {
      const r = K.badgeUser(String(req.query.badge));
      if (r.error === 'expired') return bad(res, 'That pass has refreshed. Scan it again.');
      if (r.error) return bad(res, 'That is not a club member pass.');
      id = r.uid;
    } else {
      const code = String(req.query.code || '').trim().toUpperCase();
      if (!CODE_RE.test(code)) return bad(res, 'A friend code is 6 letters and numbers.');
      const { data, error } = await sb.from('users').select('id').eq('friend_code', code).maybeSingle();
      if (error) throw error;
      if (!data) return bad(res, 'No member has that friend code.', 404);
      id = data.id;
    }
    const p = (await profiles(sb, [id])).get(id);
    if (!p) return bad(res, 'No member found.', 404);
    res.json({ profile: p, me: id === u.id, relation: id === u.id ? { state: 'self' } : relation(await myRows(sb, u.id), u.id, id) });
  } catch (err) { next(err); }
});

const friendLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Wait a minute.' } });

router.post('/friends', friendLimiter, async (req, res, next) => {
  try {
    const u = req.user, sb = req.app.locals.supabase, them = K.toId((req.body || {}).userId);
    if (!them) return bad(res, 'Choose a member.');
    if (them === u.id) return bad(res, 'That is you.');
    const { data: target, error } = await sb.from('users').select('id, name, role').eq('id', them).maybeSingle();
    if (error) throw error;
    if (!target || target.role === 'admin') return bad(res, 'No member found.', 404);
    const rows = await myRows(sb, u.id), rel = relation(rows, u.id, them);
    if (rel.state === 'friends') return bad(res, `You and ${target.name} are already friends.`, 409);
    if (rel.state === 'requested') return bad(res, `You already asked ${target.name}.`, 409);
    const now = new Date().toISOString();
    if (rel.state === 'incoming') {                            // they asked first: this accepts it
      const r = await sb.from('friendships').update({ status: 'accepted', responded_at: now }).eq('id', rel.id);
      if (r.error) throw r.error;
      return res.json({ ok: true, state: 'friends', name: target.name });
    }
    if (rel.id) {                                              // an old declined request: ask again
      const r = await sb.from('friendships').update({ requester_id: u.id, addressee_id: them, status: 'pending', responded_at: null, created_at: now }).eq('id', rel.id);
      if (r.error) throw r.error;
    } else {
      const r = await sb.from('friendships').insert({ requester_id: u.id, addressee_id: them, status: 'pending' });
      if (r.error) { if (r.error.code === '23505') return bad(res, 'A request between you already exists.', 409); throw r.error; }
    }
    res.status(201).json({ ok: true, state: 'requested', name: target.name });
  } catch (err) { next(err); }
});

async function respond(req, res, next, status) {
  try {
    const u = req.user, sb = req.app.locals.supabase, id = K.toId(req.params.id);
    const { data: r, error } = await sb.from('friendships').select('id, requester_id, addressee_id, status').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!r || r.addressee_id !== u.id || r.status !== 'pending') return bad(res, 'No pending request to answer.', 404);
    const up = await sb.from('friendships').update({ status, responded_at: new Date().toISOString() }).eq('id', id);
    if (up.error) throw up.error;
    res.json({ ok: true, state: status === 'accepted' ? 'friends' : 'none' });
  } catch (err) { next(err); }
}
router.post('/friends/:id/accept', friendLimiter, (req, res, next) => respond(req, res, next, 'accepted'));
router.post('/friends/:id/decline', friendLimiter, (req, res, next) => respond(req, res, next, 'declined'));

router.delete('/friends/:id', friendLimiter, async (req, res, next) => {
  try {
    const u = req.user, sb = req.app.locals.supabase, id = K.toId(req.params.id);
    const { data: r, error } = await sb.from('friendships').select('id, requester_id, addressee_id').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!r || (r.requester_id !== u.id && r.addressee_id !== u.id)) return bad(res, 'Not found.', 404);
    const d = await sb.from('friendships').delete().eq('id', id);
    if (d.error) throw d.error;
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Friends (with shared divisions and events we both signed up for), plus requests in and out
router.get('/friends', async (req, res, next) => {
  try {
    const u = req.user, sb = req.app.locals.supabase;
    const rows = await myRows(sb, u.id);
    const ids = [...new Set(rows.filter(r => r.status !== 'declined').map(r => other(r, u.id)))];
    const prof = await profiles(sb, [u.id, ...ids]);
    const [signups, events] = await Promise.all([
      K.inBatches([u.id, ...ids], x => sb.from('signups').select('user_id, event_id').in('user_id', x)),
      K.fetchAll(() => sb.from('events').select('id, title').order('id')),
    ]);
    const title = new Map(events.map(e => [e.id, e.title]));
    const mine = new Set(signups.filter(s => s.user_id === u.id).map(s => s.event_id));
    const myDivs = new Set((prof.get(u.id) || { divisions: [] }).divisions);
    const card = (r) => {
      const id = other(r, u.id), p = prof.get(id) || { id, name: 'Former member', divisions: [], level: 'L1' };
      const mutual = [...new Set(signups.filter(s => s.user_id === id && mine.has(s.event_id)).map(s => s.event_id))].map(e => title.get(e)).filter(Boolean);
      return { friendshipId: r.id, ...p, sharedDivisions: p.divisions.filter(d => myDivs.has(d)), mutualEvents: mutual };
    };
    res.set('Cache-Control', 'no-store');
    res.json({
      friends: rows.filter(r => r.status === 'accepted').map(card).sort((a, b) => a.name.localeCompare(b.name)),
      incoming: rows.filter(r => r.status === 'pending' && r.addressee_id === u.id).map(card),
      outgoing: rows.filter(r => r.status === 'pending' && r.requester_id === u.id).map(card),
      code: await myCode(sb, u),
    });
  } catch (err) { next(err); }
});

module.exports = router;

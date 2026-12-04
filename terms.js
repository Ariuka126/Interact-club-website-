const express = require('express');
const { requireAuth } = require('./middleware');
const K = require('./lib');

// Academic terms (club v2). Every route here needs 007_club_v2.sql.
const router = express.Router();

router.get('/v2/status', requireAuth, K.requireV2, async (req, res, next) => {
  try { res.json({ ok: true, term: await K.currentTerm(req.app.locals.supabase) }); } catch (err) { next(err); }
});

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const { requireRole } = require('./middleware');
const { audit } = require('./audit');
const TERM_COLS = 'id, label, starts_on, ends_on, is_current, archived';
const ISO = /^\d{4}-\d{2}-\d{2}$/;

router.get('/terms', requireAuth, K.requireV2, async (req, res, next) => {
  try { res.json({ terms: await K.fetchAll(() => req.app.locals.supabase.from('academic_terms').select(TERM_COLS).order('starts_on')) }); } catch (err) { next(err); }
});

// A President prepares the next school year
router.post('/terms', requireAuth, requireRole('pres'), K.requireV2, async (req, res, next) => {
  try {
    const b = req.body || {}, sb = req.app.locals.supabase;
    const label = K.str(b.label, 4, 40);
    if (!label) return bad(res, 'Name the term, e.g. 2027–2028.');
    if (!ISO.test(b.startsOn || '') || !ISO.test(b.endsOn || '') || b.endsOn <= b.startsOn) return bad(res, 'Give a start date and a later end date.');
    const { data, error } = await sb.from('academic_terms').insert({ label, starts_on: b.startsOn, ends_on: b.endsOn, is_current: false, archived: false }).select(TERM_COLS).maybeSingle();
    if (error) { if (error.code === '23505') return bad(res, 'A term with that name already exists.', 409); throw error; }
    await audit(sb, req.user, 'term.create', 'term', data.id, { label });
    res.status(201).json({ term: data });
  } catch (err) { next(err); }
});

// Start the new term: the old one becomes a read-only archive, division rosters start fresh (Sector Heads
// carry over as leads). Refused while the current term still has hours waiting for a decision.
router.post('/terms/:id/current', requireAuth, requireRole('pres'), K.requireV2, async (req, res, next) => {
  try {
    const sb = req.app.locals.supabase, id = K.toId(req.params.id);
    const { data: next_, error } = await sb.from('academic_terms').select(TERM_COLS).eq('id', id).maybeSingle();
    if (error) throw error;
    if (!next_) return bad(res, 'Term not found.', 404);
    if (next_.is_current) return bad(res, 'That term is already current.', 409);
    if (next_.archived) return bad(res, 'An archived term cannot be reopened.', 409);
    const cur = await K.currentTerm(sb);
    if (cur) {
      const { count, error: cErr } = await sb.from('hour_logs').select('id', { count: 'exact', head: true }).eq('status', 'pending');
      if (cErr) throw cErr;
      if (count) return bad(res, `${count} hour entr${count === 1 ? 'y is' : 'ies are'} still waiting for a decision. Approve or reject them before starting a new term.`, 409);
      const r = await sb.from('academic_terms').update({ is_current: false, archived: true }).eq('id', cur.id);
      if (r.error) throw r.error;
    }
    const r2 = await sb.from('academic_terms').update({ is_current: true }).eq('id', id);
    if (r2.error) throw r2.error;
    const heads = await K.fetchAll(() => sb.from('users').select('id, sector').eq('role', 'lead').order('id'));
    for (const h of heads.filter(x => K.SECTORS.includes(x.sector))) {
      const ins = await sb.from('division_members').insert({ division_key: h.sector, user_id: h.id, term_id: id, role: 'lead' });
      if (ins.error && ins.error.code !== '23505') throw ins.error;
    }
    await audit(sb, req.user, 'term.start', 'term', id, { label: next_.label, archived: cur ? cur.label : null });
    res.json({ ok: true, current: next_.label, archived: cur ? cur.label : null });
  } catch (err) { next(err); }
});

module.exports = router;

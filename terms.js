const express = require('express');
const { requireAuth } = require('./middleware');
const K = require('./lib');

// Academic terms (club v2). Every route here needs 007_club_v2.sql.
const router = express.Router();

router.get('/v2/status', requireAuth, K.requireV2, async (req, res, next) => {
  try { res.json({ ok: true, term: await K.currentTerm(req.app.locals.supabase) }); } catch (err) { next(err); }
});

module.exports = router;

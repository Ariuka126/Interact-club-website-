const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const K = require('./lib');

const router = express.Router();
const BCRYPT_ROUNDS = 12;
const SESSION_COOKIE = 'ich.sid';

// Compared against when the email is unknown, so "no such user" and
// "wrong password" take about the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});

const publicUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, sector: u.sector, mustChange: !!u.must_change_password });
// bcrypt only uses the first 72 bytes, so longer input is refused instead of silently truncated
function passwordProblem(p) {
  if (p.length < 8) return 'Password must be at least 8 characters.';
  if (Buffer.byteLength(p, 'utf8') > 72) return 'Password must be 72 bytes or fewer.';
  return null;
}

// A fresh session id on login/register prevents session fixation.
function startSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate(err => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.save(e => (e ? reject(e) : resolve()));
    });
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    // The page checks the confirm box itself and does not send it; a client that does send one gets it checked here.
    const confirmPassword = req.body.confirmPassword ?? req.body.confirm_password;

    if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Enter your full name (2 to 80 characters).' });
    if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (confirmPassword != null && password !== String(confirmPassword)) return res.status(400).json({ error: "Passwords don't match. Please enter the same password twice." });
    const bad = passwordProblem(password);
    if (bad) return res.status(400).json({ error: bad });

    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const supabase = req.app.locals.supabase;
    const { data: user, error } = await supabase
      .from('users')
      .insert({ name, email, password_hash: hash, role: 'volunteer' })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'An account with that email already exists.' });
      }
      throw error;
    }

    await startSession(req, user.id);
    res.status(201).json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    const supabase = req.app.locals.supabase;
    const { data: foundUser, error } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .single();

    if (error && error.code !== 'PGRST116') throw error;
    const user = error ? null : foundUser;
    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) return res.status(401).json({ error: 'Invalid email or password.' });
    if (user.role === 'removed') return res.status(403).json({ error: 'This account has been removed from the club. Talk to a President if you think this is a mistake.' });

    await startSession(req, user.id);
    res.json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

// Change my password. Needed after an admin issues a temporary one (must_change_password), and open to everyone.
const changeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again in a few minutes.' } });
router.post('/change-password', changeLimiter, async (req, res, next) => {
  try {
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    const current = String(req.body.current || ''), password = String(req.body.password || '');
    const bad = passwordProblem(password);
    if (bad) return res.status(400).json({ error: bad });
    if (password === current) return res.status(400).json({ error: 'Choose a password that is different from the current one.' });
    const supabase = req.app.locals.supabase;
    const { data: row, error } = await supabase.from('users').select('id, password_hash').eq('id', req.user.id).maybeSingle();
    if (error) throw error;
    if (!row || !(await bcrypt.compare(current, row.password_hash))) return res.status(400).json({ error: 'Your current password is not right.' });
    const patch = { password_hash: await bcrypt.hash(password, BCRYPT_ROUNDS) };
    if (await K.hasPwColumns(supabase)) Object.assign(patch, { must_change_password: false, password_changed_at: new Date().toISOString() });
    const { error: uErr } = await supabase.from('users').update(patch).eq('id', req.user.id);
    if (uErr) throw uErr;
    await startSession(req, req.user.id);          // a fresh session id once the password changes
    res.json({ ok: true, user: publicUser({ ...req.user, must_change_password: false }) });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res, next) => {
  req.session.destroy(err => {
    if (err) return next(err);
    res.clearCookie(SESSION_COOKIE);
    res.json({ ok: true });
  });
});

// Used by the frontend on page load. Always 200 so a logged-out visit is not a console error.
router.get('/me', (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null });
});

module.exports = router;

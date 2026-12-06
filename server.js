require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const { createSupabase, checkSupabase } = require('./supabase');
const authRoutes = require('./auth');
const { passwordGate, securityHeaders } = require('./middleware');
const K = require('./lib');

// Render sets RENDER=true; NODE_ENV may not be set there.
const isProd = process.env.NODE_ENV === 'production' || !!process.env.RENDER;

const secret = process.env.SESSION_SECRET;
if (!secret && isProd) {
  console.error('SESSION_SECRET is required in production.');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1); // Render terminates TLS in front of the app
app.disable('x-powered-by');
app.use(securityHeaders(isProd));

app.use(express.json({ limit: '1mb' }));

// Sessions persist in Postgres when DATABASE_URL is set; otherwise they live in memory
let store;
if (process.env.DATABASE_URL) {
  const pgSession = require('connect-pg-simple')(session);
  const { Pool } = require('pg');
  store = new pgSession({
    pool: new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }),
    tableName: 'user_sessions',
    createTableIfMissing: true,
  });
} else if (isProd) {
  console.warn('DATABASE_URL not set: sessions are stored in memory and reset on every restart.');
}

app.use(
  session({
    name: 'ich.sid',
    secret: secret || 'dev-only-secret-change-me',
    resave: false,
    saveUninitialized: false,
    rolling: true, // the 2-hour limit counts from the last request, so active members are not logged out mid-task
    store,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      maxAge: 2 * 60 * 60 * 1000,
    },
  })
);

const supabase = createSupabase();
app.locals.supabase = supabase;
checkSupabase(supabase)
  .then(() => require('./lib').hasGrantColumns(supabase)) // logs which migration is missing, if any
  .catch(e => console.error('[supabase] self-test crashed:', e));

// Load the logged-in user on every request
app.use(async (req, _res, next) => {
  req.user = null;
  if (req.session.userId) {
    let cols = 'id, name, email, role, sector';
    try { if (await K.hasPwColumns(supabase)) cols += ', must_change_password'; } catch (e) { console.error('[auth] schema check failed:', e.message); }
    const { data, error } = await supabase
      .from('users')
      .select(cols)
      .eq('id', req.session.userId)
      .maybeSingle();
    if (error) console.error('[auth] user lookup failed:', error.message);
    req.user = data || null;
    if (req.user && req.user.role === 'removed') { req.user = null; req.session.userId = null; } // removed from the club: signed out
  }
  next();
});

app.use(passwordGate); // a temporary password must be replaced before anything else answers

// Dedicated, individual route mount points
app.use('/api/auth', authRoutes);
app.use('/api/admin', require('./admin'));
app.use('/api/stats', require('./stats'));

// Individual app & feature routers (never chain multiple routers in a single app.use)
app.use('/api', require('./bootstrap'));
app.use('/api', require('./events'));
app.use('/api', require('./hours'));
app.use('/api', require('./people'));
app.use('/api', require('./audit'));
app.use('/api', require('./treasury'));
app.use('/api', require('./attendance'));
app.use('/api', require('./sectorroles'));
app.use('/api', require('./proposals'));
app.use('/api', require('./logistics'));
app.use('/api', require('./feedback'));
app.use('/api', require('./vault'));
app.use('/api', require('./terms'));
app.use('/api', require('./divisions'));
app.use('/api', require('./friends'));
app.use('/api', require('./tasks'));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));
// Only the public/ folder is served statically
app.use(express.static(path.join(__dirname, 'public')));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Interact Club Hub listening on port ${port}`));
}

module.exports = app;
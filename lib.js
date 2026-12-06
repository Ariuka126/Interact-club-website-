const crypto = require('crypto');

const SECTORS = ['Creative', 'Events', 'Finance', 'Community'];
const VERIFY = ['gps', 'qr', 'selfie', 'link'];
const GPS_RADIUS_M = 200;

const toId = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const isStaff = u => !!u && ['pres', 'admin'].includes(u.role);
const lvl = h => (h < 10 ? 0 : h < 25 ? 1 : h < 50 ? 2 : 3); // keep in sync with lvl() in public/index.html
const round2 = n => Math.round(n * 100) / 100;

// Presidents manage every sector; a Sector Lead only their own sector.
const canManageSector = (u, sector) => (u && u.role === 'pres') || (u && u.role === 'lead' && !!u.sector && u.sector === sector);

// ---- input helpers: return the cleaned value, or null when invalid ----
const str = (v, min, max) => {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  return s.length >= min && s.length <= max ? s : null;
};
const num = (v, min, max) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= min && n <= max ? n : null; };
const int = (v, min, max) => { const n = num(v, min, max); return n !== null && Number.isInteger(n) ? n : null; };
const list = (v, maxItems, maxLen) => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > maxItems) return null;
  const out = v.map(x => str(String(x), 1, maxLen));
  return out.includes(null) ? null : [...new Set(out)];
};
const safeJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

// ---- live check-in code: changes every 30 s, derived from a server secret ----
const WINDOW_MS = 30000;
const qrSecret = () => process.env.QR_SECRET || process.env.SESSION_SECRET || 'dev-only-qr-secret';
const qrWindow = (t = Date.now()) => Math.floor(t / WINDOW_MS);
function qrCode(eventId, win) {
  const h = crypto.createHmac('sha256', qrSecret()).update(`${eventId}:${win}`).digest();
  return String(h.readUInt32BE(0) % 1000000).padStart(6, '0');
}
// The current code or the one just before it (so a code typed at the very end of a window still works).
function qrValid(eventId, code, now = Date.now()) {
  const c = String(code == null ? '' : code).trim();
  if (!/^\d{6}$/.test(c)) return false;
  const w = qrWindow(now);
  return [w, w - 1].some(x => crypto.timingSafeEqual(Buffer.from(qrCode(eventId, x)), Buffer.from(c)));
}
// ---- member check-in badge: shown only on the member's own phone, a new code every 30 s ----
// Token "ICH1.<userId>.<window>.<signature>". A printed copy or an old screenshot stops working within a minute.
const badgeSig = (uid, win) => crypto.createHmac('sha256', qrSecret()).update(`badge:${uid}:${win}`).digest('base64url').slice(0, 16);
const badgeToken = (uid, now = Date.now()) => { const w = qrWindow(now); return `ICH1.${uid}.${w}.${badgeSig(uid, w)}`; };
function badgeUser(token, now = Date.now()) {
  const m = /^ICH1\.(\d{1,9})\.(\d{1,12})\.([A-Za-z0-9_-]{16})$/.exec(String(token == null ? '' : token).trim());
  if (!m) return { error: 'invalid' };
  const uid = Number(m[1]), win = Number(m[2]), w = qrWindow(now);
  if (!crypto.timingSafeEqual(Buffer.from(badgeSig(uid, win)), Buffer.from(m[3]))) return { error: 'invalid' };
  if (win !== w && win !== w - 1) return { error: 'expired' };
  return { uid };
}
// ---- volunteer task check-in (club v2): rotating 45 s code on the officer's screen ----
// QR text "ICHT.<taskId>.<window>.<signature>" and, for the same window, a 6-digit PIN to type.
const TASK_WINDOW_MS = 45000, OFFLINE_GRACE_MS = 20 * 60 * 1000;
const taskWindow = (t = Date.now()) => Math.floor(t / TASK_WINDOW_MS);
const taskSig = (id, win) => crypto.createHmac('sha256', qrSecret()).update(`task:${id}:${win}`).digest('base64url').slice(0, 16);
const taskPin = (id, win) => String(crypto.createHmac('sha256', qrSecret()).update(`taskpin:${id}:${win}`).digest().readUInt32BE(0) % 1000000).padStart(6, '0');
const taskToken = (id, now = Date.now()) => { const w = taskWindow(now); return `ICHT.${id}.${w}.${taskSig(id, w)}`; };
const taskSecondsLeft = (now = Date.now()) => Math.max(1, Math.ceil(((taskWindow(now) + 1) * TASK_WINDOW_MS - now) / 1000));
// Is this window acceptable now? Live scans: this window or the one before. Queued (offline) scans: any
// past window that ended no more than 20 minutes ago. Never a future window.
function taskWindowOk(win, { queued = false, now = Date.now() } = {}) {
  const w = taskWindow(now);
  if (win > w) return false;
  if (win >= w - 1) return true;
  return queued && (win + 1) * TASK_WINDOW_MS >= now - OFFLINE_GRACE_MS;
}
function taskTokenParse(token) {
  const m = /^ICHT\.(\d{1,9})\.(\d{1,12})\.([A-Za-z0-9_-]{16})$/.exec(String(token == null ? '' : token).trim());
  if (!m) return null;
  const id = Number(m[1]), win = Number(m[2]);
  return crypto.timingSafeEqual(Buffer.from(taskSig(id, win)), Buffer.from(m[3])) ? { taskId: id, win } : null;
}
const qrSecondsLeft = (now = Date.now()) => Math.max(1, Math.ceil(((qrWindow(now) + 1) * WINDOW_MS - now) / 1000));

function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = d => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Hours a log is worth: the event's hours plus any overtime a Co-President approved.
const logHours = l => l.hours + (l.overtime_status === 'approved' ? l.overtime_hours || 0 : 0);

// Is 006_hour_grants.sql applied? President grants and QR check-ins need its columns. Until it runs, the
// app keeps working without them (no grants), and this re-checks once a minute so no restart is needed.
const SCHEMA = { grants: null, at: 0 };
async function hasGrantColumns(sb) {
  if (SCHEMA.grants === true) return true;
  if (SCHEMA.grants === false && Date.now() - SCHEMA.at < 60000) return false;
  const { error } = await sb.from('hour_logs').select('id, grant_type, grant_scope').limit(1);
  SCHEMA.at = Date.now();
  if (!error) return (SCHEMA.grants = true);
  if (/42703|PGRST204|grant_|does not exist|column/i.test(`${error.code} ${error.message}`)) {
    if (SCHEMA.grants !== false) console.error('[schema] hour_logs has no grant columns. Run 006_hour_grants.sql in the Supabase SQL editor; grants and QR check-in are off until then.');
    return (SCHEMA.grants = false);
  }
  throw error;
}
const NEEDS_MIGRATION = 'This needs a database update. Ask an admin to run 006_hour_grants.sql in Supabase.';

// Is 007_club_v2.sql applied (terms, divisions, chat, friends, tasks)? Same pattern: off until it runs, re-checked each minute.
const SCHEMA2 = { ok: null, at: 0 };
async function hasV2Schema(sb) {
  if (SCHEMA2.ok === true) return true;
  if (SCHEMA2.ok === false && Date.now() - SCHEMA2.at < 60000) return false;
  let error = null;
  try { ({ error } = await sb.from('academic_terms').select('id').limit(1)); } catch (e) { error = e; }
  SCHEMA2.at = Date.now();
  if (!error) return (SCHEMA2.ok = true);
  if (/42P01|PGRST20[25]|academic_terms|does not exist|unknown table|schema cache/i.test(`${error.code} ${error.message}`)) {
    if (SCHEMA2.ok !== false) console.error('[schema] club v2 tables are missing. Run 007_club_v2.sql in the Supabase SQL editor; divisions, chat, friends and tasks are off until then.');
    return (SCHEMA2.ok = false);
  }
  throw error;
}
const NEEDS_V2 = 'This needs a database update. Ask an admin to run 007_club_v2.sql in Supabase.';
// Is 008_password_reset.sql applied (users.must_change_password)? Same pattern as the checks above.
const SCHEMA3 = { ok: null, at: 0 };
async function hasPwColumns(sb) {
  if (SCHEMA3.ok === true) return true;
  if (SCHEMA3.ok === false && Date.now() - SCHEMA3.at < 60000) return false;
  const { error } = await sb.from('users').select('id, must_change_password').limit(1);
  SCHEMA3.at = Date.now();
  if (!error) return (SCHEMA3.ok = true);
  if (/42703|PGRST204|must_change|does not exist|column/i.test(`${error.code} ${error.message}`)) {
    if (SCHEMA3.ok !== false) console.error('[schema] users has no must_change_password column. Run 008_password_reset.sql in the Supabase SQL editor; password resets are off until then.');
    return (SCHEMA3.ok = false);
  }
  throw error;
}
const SCHEMA4 = { ok: null, at: 0 };
async function hasRemoveColumns(sb) {
  if (SCHEMA4.ok === true) return true;
  if (SCHEMA4.ok === false && Date.now() - SCHEMA4.at < 60000) return false;
  const { error } = await sb.from('users').select('id, removed_prev_role').limit(1);
  SCHEMA4.at = Date.now();
  if (!error) return (SCHEMA4.ok = true);
  if (/42703|PGRST204|removed_prev|does not exist|column/i.test(`${error.code} ${error.message}`)) {
    if (SCHEMA4.ok !== false) console.error('[schema] users has no removed_prev_role column. Run 009_remove_members.sql in the Supabase SQL editor; "Remove from club" is off until then.');
    return (SCHEMA4.ok = false);
  }
  throw error;
}
const NEEDS_REMOVE = 'This needs a database update. Ask an admin to run 009_remove_members.sql in Supabase.';
const NEEDS_PW = 'This needs a database update. Ask an admin to run 008_password_reset.sql in Supabase.';
// A readable temporary password: 12 characters in three groups, no look-alikes (I, O, 0, 1).
const TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
function tempPassword() {
  const b = require('crypto').randomBytes(12);
  const c = Array.from(b, x => TEMP_ALPHABET[x % TEMP_ALPHABET.length]).join('');
  return c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8, 12);
}
// Express guard for every v2 route
const requireV2 = async (req, res, next) => {
  try { if (!(await hasV2Schema(req.app.locals.supabase))) return res.status(503).json({ error: NEEDS_V2 }); next(); } catch (e) { next(e); }
};
// The current academic term (null if none is marked current yet).
async function currentTerm(sb) {
  const { data, error } = await sb.from('academic_terms').select('id, label, starts_on, ends_on, is_current, archived').eq('is_current', true).maybeSingle();
  if (error) throw error;
  return data || null;
}
// Rows written before 007 have no term: they belong to the current term.
const inTermId = (row, termId, currentId) => termId == null || (row.term_id == null ? currentId : row.term_id) === termId;
async function viewTerm(sb, requested) {
  const cur = await currentTerm(sb), id = toId(requested);
  if (!id || (cur && id === cur.id)) return { cur, view: cur };
  const { data, error } = await sb.from('academic_terms').select('id, label, starts_on, ends_on, is_current, archived').eq('id', id).maybeSingle();
  if (error) throw error;
  return { cur, view: data || cur };
}
const DIVISION_NAME = { Creative: 'Art & Design', Events: 'Events & Operations', Finance: 'Finance & Marketing', Community: 'Community & Partnership' };

// Supabase returns at most 1000 rows per request, so read big tables page by page.
async function fetchAll(buildQuery) {
  const PAGE = 1000, rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await buildQuery().range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}
// `.in('id', [...])` puts every id in the URL, so keep each request small.
async function inBatches(ids, run, size = 150) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) {
    const { data, error } = await run(ids.slice(i, i + size));
    if (error) throw error;
    out.push(...data);
  }
  return out;
}

// Approved hours per member, split into in-school and out-of-school.
// A President's manual grant has no event; it says itself which side it counts toward (grant_scope).
function hoursByUser(approvedLogs, eventType) {
  const m = new Map();
  for (const l of approvedLogs) {
    const t = m.get(l.user_id) || { in: 0, out: 0 };
    const type = l.event_id == null ? l.grant_scope : eventType.get(l.event_id);
    if (type === 'out') t.out += logHours(l); else t.in += logHours(l);
    m.set(l.user_id, t);
  }
  return m;
}

const eventOut = (e, signups = []) => ({
  id: e.id, title: e.title, sector: e.sector, hours: e.hours, capacity: e.capacity,
  volunteerSlots: e.volunteer_slots, location: e.location, dateLabel: e.date_label, type: e.type,
  verification: safeJson(e.verification, []), shifts: safeJson(e.shifts, null), points: safeJson(e.points, null),
  days: e.days || 1, waiver: !!e.waiver_required, setup: !!e.is_setup, active: !!e.is_active,
  lat: e.lat == null ? null : e.lat, lng: e.lng == null ? null : e.lng,
  signups: signups.filter(s => !s.is_volunteer).map(s => ({ u: s.user_id, shift: s.shift })),
  vsign: signups.filter(s => s.is_volunteer).map(s => s.user_id),
});

// ---- helpers used by sectorroles.js and treasury.js ----
const isPres = u => !!u && u.role === 'pres';
const canRunSector = canManageSector;
const SECTOR_LABEL = Object.fromEntries(SECTORS.map(s => [s, s]));
// ASSUMPTION: the Finance Head is a Sector Lead in the Finance sector. Check this against seed.js.
const canTreasury = u => isPres(u) || (!!u && u.role === 'lead' && u.sector === 'Finance');
// Money is stored as a whole number of cents to avoid floating-point drift.
const cents = n => Math.round(Number(n) * 100);
const normalizeLink = v => {
  if (typeof v !== 'string') return null;
  try {
    const value = v.trim();
    if (!value) return null;
    const u = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return ['http:', 'https:'].includes(u.protocol) && u.hostname.includes('.') ? u.href : null;
  } catch { return null; }
};

module.exports = {
  SECTORS, VERIFY, GPS_RADIUS_M, toId, isStaff, lvl, round2, canManageSector,
  str, num, int, list, safeJson, qrWindow, qrCode, qrValid, qrSecondsLeft, badgeToken, badgeUser, distanceM,
  TASK_WINDOW_MS, taskWindow, taskPin, taskToken, taskSecondsLeft, taskWindowOk, taskTokenParse,
  logHours, fetchAll, inBatches, hoursByUser, eventOut, hasGrantColumns, NEEDS_MIGRATION, hasV2Schema, NEEDS_V2, requireV2, hasPwColumns, NEEDS_PW, hasRemoveColumns, NEEDS_REMOVE, tempPassword, currentTerm, DIVISION_NAME, inTermId, viewTerm,
  isPres, canRunSector, SECTOR_LABEL, canTreasury, cents, normalizeLink,
};
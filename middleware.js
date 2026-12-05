// Role checks use req.user, which server.js reloads from the database on every request.
// That means a demoted admin loses access immediately, instead of keeping a stale role
// stored in their session until they log out.
const norm = r => String(r || '').toLowerCase();

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  next();
}

function requireRole(...roles) {
  const allowed = roles.map(norm);
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    if (!allowed.includes(norm(req.user.role))) return res.status(403).json({ error: 'You do not have access to this.' });
    next();
  };
}

const requireAdmin = requireRole('admin');

// After an admin issues a temporary password, nothing but the auth routes answers until the member
// picks their own. Mounted in server.js after the user is loaded; the page shows the change screen.
function passwordGate(req, res, next) {
  const url = req.originalUrl || req.url || '';
  // only the API is gated: the page and its files must still load so the member can choose a new password
  if (req.user && req.user.must_change_password && /^\/api(\/|$|\?)/.test(url) && !/^\/api\/auth(\/|$|\?)/.test(url)) {
    return res.status(403).json({ error: 'Choose a new password to continue.', mustChange: true });
  }
  next();
}
// Ready for the event and approval routes: requireRole('pres', 'admin')

// Browser hardening headers (no extra dependency). The page uses inline script and style, so CSP allows
// 'unsafe-inline' for those but nothing else: scripts only from this site and the pinned jsDelivr libraries,
// fonts only from Google Fonts, no framing, no plugins, API calls only to this site.
const CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:", "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'",
  "worker-src 'self' blob:", "manifest-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
].join('; ');
function securityHeaders(isProd) {
  return (_req, res, next) => {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

module.exports = { requireAuth, requireRole, requireAdmin, passwordGate, securityHeaders, CSP };

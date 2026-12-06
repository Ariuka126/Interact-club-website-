# Interact Club Hub

Express + Supabase (Postgres) backend with session login (bcryptjs). The page in `public/` runs entirely on
live data: there is no sample data anywhere in the app.

## Files

```
server.js         app setup, sessions, user loading, routes, static hosting (only public/ is served)
supabase.js       Supabase client (service_role key)
auth.js           /api/auth/register | login | logout | me | change-password
admin.js          /api/admin/*   user roles, pending-hours queue (admin only)
stats.js          /api/stats     dashboard numbers
bootstrap.js      /api/bootstrap everything a screen needs, scoped to who is asking
events.js         create/edit/delete events, sign-ups, volunteer slots, live check-in code, approve-all, QR door check-in
hours.js          check-in submission, President hour grants, proof photos, review, overtime, feed (cheer/comment/flag)
people.js         promotion requests, certificates, Rotary CSV export
divisions.js      division hubs, membership, live chat (SSE), unread counts            (club v2)
friends.js        member pass, friend codes, lookups, friend requests and lists        (club v2)
tasks.js          volunteer tasks, rotating 45 s QR/PIN, check-in incl. offline queue  (club v2)
terms.js          academic terms: create, start (archive the old one), v2 status       (club v2)
lib.js            shared helpers (validation, live code, distance, paging)
middleware.js     requireAuth, requireRole, requireAdmin, passwordGate, security headers (CSP etc.)
schema.sql        full schema for a fresh database (already includes everything below)
*.sql             upgrades for an existing database, in the repo root: 002 admin role | 003 old sample-data cleanup |
                  006 hour grants + QR check-in | 007 club v2 | 008 password reset | 009 remove members
public/index.html the app
tests             npm test  (runs all.js: every suite, including grants.js and v2-spec.js; no install needed)
```

## Set up, in this order

1. New database: run `schema.sql` in the Supabase SQL editor and skip to step 6. Existing database: run the upgrades below
   that you have not run yet (each one is safe to run again).
2. If the database still has the old sample data, run `003_cleanup_sample_data.sql` (read it first; it keeps accounts).
3. Supabase SQL editor: run `006_hour_grants.sql` (safe to run again; **re-run it if you ran an earlier copy**, so grants can be
   revoked). Until it runs the app still loads, but grants and QR check-in stay off and the server log says so.
4. Supabase SQL editor: run `007_club_v2.sql` (after 006; safe to run again). It adds terms, divisions, chat, friends,
   volunteer tasks and their check-ins, locked to the server (RLS on, no public access). Until it runs the app works as
   before and the club-v2 pages stay hidden; the server log names the file.
5. Supabase SQL editor: run `008_password_reset.sql` (safe to run again). It lets admins issue a temporary password
   and makes the member choose a new one at the next login. Until it runs, *Reset password* says the file is needed;
   *Change password* works either way.
6. Supabase SQL editor: run `009_remove_members.sql` (safe to run again). It lets Presidents and admins remove someone
   from the club and restore them later. Until it runs, *Remove* says the file is needed; *Delete* works either way.
7. Render environment: `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `DATABASE_URL`. Optional: `QR_SECRET`
   (secret for the live check-in codes, badges and task codes; defaults to `SESSION_SECRET`).
8. Deploy. `npm test` runs on every push (GitHub Actions, `.github/workflows/test.yml`).

## Club v2 (needs 007_club_v2.sql)

- **Navigation.** Desktop: a sidebar listing every page under Dashboard · Divisions & Chat · Events & QR · Roster &
  Approvals · My Passport. Phones: a bottom bar (Home · Divisions · **Scan** · Events · Passport) and an *All pages* sheet.
- **Divisions** are the four sectors (Creative is shown as *Art & Design*), with membership per term. Each hub shows its
  leads, members, this term's hours, active tasks and a **live chat** (Server-Sent Events from this server; pin and delete
  for leads and Presidents; unread badges). The chat hub lives in the server process: fine for one Render instance; two or
  more instances would need a shared message bus.
- **Friends.** Every member has a pass (the live badge QR) and a 6-character friend code. Scanning or typing it opens a
  small profile (name, divisions, level) with *Add friend*. Friends lists show shared divisions and events.
- **One scanner** (Scan button) reads member passes, friend codes, event posters and task codes, with a typed-code box.
- **Event join QR.** *Join QR* on an event shows a poster (full screen / print). Scanning it signs the member up (same
  rules as *Sign up*; waiver events open the waiver).
- **Volunteer tasks.** *Tasks* on an event: jobs like "Stage Setup – 2 h" with a division, hours, places and approval
  (Sector Head, or automatic). *Show code* puts a QR and a 6-digit PIN on screen that change every **45 seconds**, so a
  shared screenshot stops working within a minute. Tasks always belong to an event (so their hours reach the normal
  approvals); each member checks in once per task.
- **Offline queue.** A scan made with no connection is saved on the phone (*Queued – will sync when online*) and sent
  when it comes back. Queued task scans are accepted up to 20 minutes late and **always** wait for a Sector Head.
- **Command Center.** *Pending approvals*, *Flagged entries* and *On the keeplist* open a drawer: select all, approve
  selected, reject with a note, dismiss flags, promote. `?` on each tile explains its rule.
- **My Passport.** Tier progress with the exact hours to the next tier, badges, events served, pass and friend code, and
  **Download certificate (PDF)** (jsPDF; drawn with the browser's fonts so Mongolian names print correctly).
- **Terms.** Presidents create the next term and start it (Terms page). Starting archives the old term (read-only, still
  browsable from the sidebar term picker) and gives fresh division rosters; it is refused while hours are still pending.
  Totals, leaderboard and Command Center follow the term being viewed; certificates are all-time.

## How the app works now

- **Everything is loaded from `GET /api/bootstrap`** after login and after every change. Nothing is changed in the browser first.
- **Empty is empty.** No events: "No events yet". No posts: "No posts yet". Nothing flagged: "No flagged entries".
- **Who creates events:** Sector Leads (own sector) and Co-Presidents/admins (any sector: switch to the Sector Lead view and pick a sector).
- **Check-in is real:**
  - GPS: the browser's location must be within 200 m of the venue (set with "Use my current location" when creating the event).
  - Live code: a 6-digit code made by the server, changing every 30 seconds, shown on the lead's screen and checked by the server.
  - Photo: taken live with the camera (no uploads). Link: for off-site work.
  - Hours come from the event, never from the member.
  - QR door check-in: a member opens **Show My Check-In QR** on My impact. It is a live code on their phone only (`GET /api/badge`,
    signed by the server, new every 30 s), so printouts and screenshots stop working within a minute. The Sector Head, a President or
    an admin taps **Scan QR Check-In** (on the event, or in Command Center → Active events) and scans it (`POST /api/events/checkin`).
    The event's hours are approved at once; a second scan the same day is refused. Someone who did not sign up can be added as a
    **walk-in** from the same dialog (capacity applies; events that need a waiver refuse walk-ins). No camera: pick the member from the
    roster in the dialog. The camera needs HTTPS (Render provides it).
- **Hour grants:** `+ Grant Hours` awards approved hours for service outside an event (`POST /api/hours/grant`): Presidents and admins
  for anyone (Command Center, Roster), Sector Heads for members of their own sector (Approvals, Sectors). Grants count in totals, the
  leaderboard, certificates and the CSV report, and are audit-logged. A President revokes or restores a grant from Overrides → Recent
  decisions with a written reason; nothing is deleted.
- **Look (theme v3, "youthful"):** warm cream `#FFF6E6`, deep navy `#14213D` (sidebar, phone bars, the hours block),
  the crest's royal blue `#1F3FA8`, crimson `#C8323C` (passport) and gold `#F7A81B` (the main action, the open page).
  Unbounded for headlines and big numbers, Manrope for text, Caveat for one hand-written accent per screen, JetBrains Mono
  for codes and IDs; all carry full Cyrillic (Ө Ү). Pill buttons, colour blocks instead of outlined boxes, the endless knot
  as the only ornament. Tokens are at the top of the "Club theme v3" block in `public/index.html`; matching dark mode.
- **"You're in":** right after someone creates an account they get a full-screen welcome (their name on a member card,
  level 1, what happens next) with *Find my first event*. It is shown once, never on later logins.
- **Public page:** signed-out visitors see the club's report: live verified hours, active projects, funds raised (₮),
  members (`GET /api/public/summary`, aggregates only, no names), the four sectors, recent projects, the member login,
  and an EN / MN switch (remembered per browser). Mongolian copy is in `I18N.mn`.
- **Roles:** volunteer, member, lead, pres, admin. Co-Presidents promote volunteers; every other role change is an admin's (Admin Panel).
- **Sectors** feed the sector leaderboard. Set them in the Admin Panel (Sector Leads must have one; Members may).
- **Certificate** has a Print / save-as-PDF button; the Rotary report is a real CSV download from the server.

## Accounts, language, install

- **Forgotten password.** Admin Panel → roster → *Reset password* shows a one-time temporary password (copy it and
  give it to the member in person). Only its hash is stored and the reset is in the audit log. At the next login the
  member sees *Choose a new password*; the API refuses everything else until they do (the page itself still loads).
  Needs `008_password_reset.sql`.
- **Removing people** (Roster, Presidents and admins). *Remove* takes someone out of the club: they cannot log in
  (and are signed out at once), leave the roster, this term's divisions and every active event, but their approved hours
  stay on record; they are listed under *Removed from the club* with *Restore*. *Delete* erases the account with its
  hours, sign-ups and posts, after you type their name. Both need a reason and go in the audit log. Presidents can act on
  volunteers, members and Sector Heads; only an admin can act on a President or an admin; nobody on themselves. If the
  database must keep records linked to someone (for example treasury entries), Delete says to use Remove instead.
- **Change password** is in the account menu for everyone (current password, then the new one twice).
- **Security.** Content-Security-Policy (scripts only from this site and jsDelivr, fonts from Google), no framing,
  nosniff, strict referrer, camera and location only for this site, HSTS in production. Sessions last 2 hours from the
  last request (rolling).
- **Mongolian in the app.** EN / МН in the account menu (and on the public page). The choice is remembered on the
  device. UI phrases are translated as screens draw; names, titles, chat and anything people typed stay as written.
  New UI text needs an entry in `MN_UI` in `public/index.html`, or it shows in English.
- **Install on a phone.** The page has a web-app manifest and icons, so *Add to Home Screen* gives it its own icon and
  a full-screen window. (No offline service worker: the app needs the network for live data.)
- **Milestones.** The first approved hours and each level-up show a celebration once on that device. Members with no
  division this term are asked once to *Pick your crew*.

## Removed with the sample data

The in-browser demo (70 invented members, 12 events, fake photos and feed), the "Reset sample data" button, the pretend QR picture,
the distance slider used to fake GPS, the Order-run tracker and the Streak Master badge (it needs event dates the app does not store).

## Tests

`node tests/api.js` (permissions, validation, data scoping) and `node tests/e2e.js` (the real page driving the real routes,
several users, every screen and flow). They use in-memory stand-ins, so they need no database, network or install.
They do not test a real browser camera, GPS chip or Supabase; try those once after deploying.

## Look and feel

All styling is in the `<style>` block of `public/index.html`. The last layer, "Club theme v3", holds the current tokens and
components; the older layers under it are kept because some tests read them. The design was drawn first on a design canvas
("Interact Club – Youthful Redesign"). Body text meets WCAG AA contrast in light and dark, and the welcome animation stops
for people who ask their device for reduced motion.

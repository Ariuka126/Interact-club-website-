# Todo: Club v2

Plan: `tasks/plan.md`. Every task: failing test first (`v2.js` suite), then code, then `npm test` (all suites) green,
then one commit. Browser checks use the Playwright harness (real page, `/api` routed into the real routes).

## [x] T0 Migration `007_club_v2.sql`
Verified on a throwaway Postgres 16: applies after schema.sql + 006, re-runs cleanly, backfills divisions from
sectors and terms on old rows, refuses stray event-less logs / duplicate check-ins / reverse duplicate friendships /
a second current term / empty or unknown-division messages; `anon` cannot read new tables.

## [x] T1 Schema guard + harness support
- [ ] `K.hasV2Schema(sb)` (cached, re-checks every 60 s) like `hasGrantColumns`; bootstrap exposes `features.v2`
- [ ] `harness.js` knows the new tables (+ uniques) and the new routers
- [ ] Without 007: every v2 route → 503 naming `007_club_v2.sql`; app still loads
Verify: `npm test`; v2.js "no migration" cases. Files: `lib.js`, `bootstrap.js`, `harness.js`, `v2.js`, `all.js`. Size: S

## [x] T2 Visual system + desktop sidebar
- [ ] New tokens (paper `#F7F5F0` / obsidian `#111110`, `#005DAA`, gold `#F7A81B`, ink); mono only for hours/times/IDs
- [ ] Left sidebar with 5 headings listing every page for the role; no "More"; active item obvious
- [ ] All tab keys still inside `<nav class="tabs" role="tablist">`; role switcher stays in the account menu
Verify: `npm test`; screenshots desktop light/dark. Files: `public/index.html`, `grants.js` (nav assertions). Size: M

## [x] T3 Mobile shell + feedback states
- [ ] Bottom bar (Home, Divisions, Scan (centre), Events, Passport) under 760 px; "All pages" sheet for the rest
- [ ] Skeleton screen while bootstrap loads (cold start); buttons disable + show progress until the request ends
- [ ] Toasts for the named actions ("Hours approved", "Joined Art & Design", "Checked into Stage Setup")
Verify: `npm test`; 390 px screenshots; double-click a submit → one request. Files: `public/index.html`, `v2.js`. Size: M

### Checkpoint A — existing checks green; new shell reviewed on desktop / phone / dark

## [ ] T4 Divisions hub
- [ ] `GET /api/divisions` (all four: leads, member count, term hours, active tasks, my membership)
- [ ] `POST /api/divisions/:key/join|leave` (members), `POST /api/divisions/:key/members` assign/remove/make lead (pres; leads for their own)
- [ ] Hub view: leads, members, hours, tasks; "Join Art & Design" toast
Verify: `npm test` (permissions, term scoping). Files: `divisions.js`, `server.js`, `public/index.html`, `v2.js`. Size: M

## [ ] T5 Division chat (SSE)
- [ ] `GET /api/divisions/:key/messages?before=` history (members of that division, officers)
- [ ] `POST …/messages` (1–1000 chars, rate-limited), `POST …/messages/:id/pin`, `DELETE …/messages/:id` (lead/pres, soft)
- [ ] `GET …/stream` SSE: new/pinned/deleted events, heartbeat, `Last-Event-ID`; unread counts via `division_reads`
- [ ] UI: initials avatar, role badge, mono timestamps, pinned bar, unread badges, auto-scroll unless reading history
Verify: `npm test` (non-member refused, moderation, unread math); two browsers chatting live. Size: M

## [ ] T6 Member pass + friends
- [ ] `friend_code` (6 chars, no look-alike letters) created on first use; `GET /api/me/pass`
- [ ] `GET /api/members/lookup?code=|badge=` → mini profile (name, divisions, L1–L4) — no email, no hours detail
- [ ] `POST /api/friends` (request), `POST /api/friends/:id/accept|decline`, `DELETE /api/friends/:id`, `GET /api/friends` (shared divisions, mutual events)
Verify: `npm test` (no self/duplicate, privacy of lookup). Size: M

## [ ] T7 Unified scanner
- [ ] One scanner modal (html5-qrcode, existing SRI loader) + manual code box; recognises `ICH1.` (member), `ICHE.` (event), `ICHT.` (task), 6-char friend code, 6-digit task PIN
- [ ] Opens from the bottom bar Scan button and the header; camera-permission and no-camera states
Verify: `npm test` (dispatch per prefix via manual entry); fake-camera Chromium scan. Size: S

### Checkpoint B — join a division, chat live in two browsers, scan each other, become friends

## [ ] T8 Event join QR
- [ ] Join token on create (and lazily for old events); `GET /api/events/:id/join-qr` (officers); full-screen projector view with Print
- [ ] `POST /api/events/join {token}` → signup (`joined_via='qr'`, capacity + waiver rules), "My events" updates
Verify: `npm test`. Size: S

## [ ] T9 Volunteer tasks + rotating check-in
- [ ] CRUD `POST/PATCH/DELETE /api/tasks` (division lead for own division, pres; optional event; hours 0.25–12; pending/auto; capacity)
- [ ] `GET /api/tasks/:id/token` (officer): token + 6-digit PIN for the current 45 s window; projector view with countdown
- [ ] `POST /api/tasks/checkin {token|pin, taskId}` → `hour_logs` + `task_checkins`; one per member per task; confirmation screen
Verify: `npm test` (expired/forged token, wrong division, capacity, auto vs pending, duplicate). Size: M

## [ ] T10 Offline queue
- [ ] Failed network on join/check-in → saved in `localStorage` ("Queued – will sync when online" badge)
- [ ] Sync on `online` + app start; server accepts a queued task token ≤ 20 min after its window, forces `pending`, `offline=true`
Verify: `npm test` (late/forged queued scans refused, queued ones pending); browser offline simulation. Size: S

### Checkpoint C — an event night end to end, including a Wi-Fi drop

## [ ] T11 Approvals drawer
- [ ] Command Center "Pending approvals", "Flagged entries", "On the keeplist" are buttons opening a filtered drawer
- [ ] `POST /api/hours/batch-review {ids, status, note}` (same rules as single review; per-id result); Approve, Reject with note, Batch approve selected
- [ ] `?` tooltips: what flags an entry, what puts a member on the keeplist (from the attendance rule)
Verify: `npm test`. Size: M

## [ ] T12 My Passport
- [ ] Member home → Passport: exact progress to next tier, earned badges, pass QR, friends, events attended
- [ ] "Download certificate (PDF)" via jsPDF (pinned version + SRI), named `Certificate-<Name>.pdf`
Verify: `npm test`; downloaded PDF opens and shows name/hours/ID. Size: M

## [ ] T13 Academic terms
- [ ] `GET/POST /api/terms`, make current, archive (pres); selector in the header (current by default)
- [ ] Totals, leaderboard, roster, Command Center filtered by term; archived term = read-only (writes refused)
Verify: `npm test` (two terms, totals split, archive refuses writes). Size: M

## [ ] T14 Docs + final pass
- [ ] README setup order (006 → 007) and features; `schema.sql` mirrors 007; final screenshots
Verify: `npm test`. Size: S

### Checkpoint D — all green, reviewed, ready to push

# Implementation Plan: Club v2 (divisions & chat, QR friends, QR events & tasks, governance, passport, terms)

Source spec: the user's "/build" brief of 2026-12-04 (no SPEC.md in the repo). Decisions confirmed with the user:
divisions = the existing 4 sectors, extended; chat over Server-Sent Events through Express; certificate as a real
PDF file (jsPDF, loaded on demand). Previous plan archived in `tasks/archive/`.

## How the app works today (inspection)
| Area | Today | Files |
|---|---|---|
| Auth | Express sessions (`express-session`, Postgres store), bcrypt, `req.user` reloaded on every request | `server.js`, `auth.js`, `middleware.js` |
| RBAC | `users.role` ∈ volunteer/member/lead/pres/admin + `users.sector`; `requireRole()`, `K.canManageSector()`, `K.isStaff()` | `middleware.js`, `lib.js` |
| Data access | Supabase JS with the **service key** (server only). RLS on, no policies → browser has no DB access | `supabase.js` |
| Hours | `hour_logs` (pending → approved/rejected by Sector Head; overtime; flags); grants + QR door check-in (`grant_type`) | `hours.js`, `events.js`, `bootstrap.js` |
| Events | `events` (+ GPS/live-code/selfie/link verification), `signups` = participants, `logistics_tasks` = checklists | `events.js`, `logistics.js` |
| Sectors | 4 fixed keys `Creative/Events/Finance/Community`; Sector Heads; `sector_roles` openings | `lib.js`, `sectorroles.js` |
| Certificate | HTML + `window.print()` ("Save as PDF"); data from `GET /api/certificate/:id` | `people.js`, `public/index.html` |
| Frontend | one file `public/index.html`: state `S`, data `M/E/L`, `VIEW[role][tab]`, actions `A`, `render()` | `public/index.html` |
| Tests | `npm test` → `all.js` (7 suites, 618 checks) on an in-memory Supabase + fake DOM (`harness.js`) | `*.js` at repo root |

## Architecture decisions
- **Divisions = sectors.** `divisions` table keyed by the sector keys; Creative displayed as "Art & Design". Multi-division
  membership per term in `division_members` (backfilled from `users.sector`; Sector Heads = leads). `users.sector`
  stays the officer's home division for existing permission checks.
- **No parallel ledgers.** Event participants stay in `signups` (+ `joined_via`). Task check-ins write hours into
  `hour_logs` (`grant_type='task_checkin'`, `task_id`), so totals/approvals/certificates/CSV need no new math.
  `task_checkins` is the per-scan anti-cheat record.
- **Chat = SSE.** `GET /api/divisions/:key/stream` (text/event-stream, heartbeat 25 s, `Last-Event-ID` resume) fed by an
  in-process pub/sub; messages persisted first, then broadcast. Single Render instance → in-memory hub is enough;
  documented limit if the app ever scales to 2+ instances.
- **QR tokens (all HMAC with the server secret, no secret in the page):**
  - member pass: existing rotating badge `ICH1.<uid>.<win>.<sig>` (30 s) + static 6-char `friend_code` fallback;
  - event join: static random `events.join_token` (`ICHE.<token>`), poster-safe because joining only signs you up;
  - task check-in: rotating `ICHT.<taskId>.<win45>.<sig>` every **45 s** on the officer's projector, plus the same
    window rendered as a 6-digit PIN for people whose camera fails.
- **Offline queue vs anti-cheat.** A queued task scan keeps its token and device time. The server accepts it only if
  the token's window is valid, it arrives **≤ 20 min** after that window, and it is then **always `pending` +
  `offline=true`** (never auto-approved). Joins (non-rotating) sync normally.
- **Terms.** `academic_terms` with one `is_current`; `term_id` on hour_logs/events/division_members/volunteer_tasks
  (default = current). A term selector filters leaderboards/rosters/totals; archived terms are read-only (server
  rejects writes whose row belongs to a non-current term).
- **Navigation.** Desktop: left sidebar listing **every** page under 5 headings (Dashboard · Divisions & Chat · Events &
  QR · Roster & Approvals · My Passport) — no "More". Mobile: fixed bottom bar (Home · Divisions · **Scan** · Events ·
  Passport) + a labelled "All pages" sheet. The sidebar stays `<nav class="tabs" role="tablist">` so every tab key the
  tests look for remains inside it.
- **Visual system.** Warm paper `#F7F5F0` (light) / obsidian `#111110` (dark), Interact Royal Blue `#005DAA`, Rotary
  gold `#F7A81B` for the primary action and verified marks, ink text; Plus Jakarta Sans display, Inter body,
  JetBrains Mono only for hours, timestamps, member IDs. Fewer boxes: sections separated by type and space.
- **Schema guard.** Like `K.hasGrantColumns`, a `K.hasV2Schema(sb)` check: until `007_club_v2.sql` runs, v2 routes
  answer 503 naming the file and the UI hides v2 features; everything existing keeps working.

## File-by-file
| File | Change |
|---|---|
| `007_club_v2.sql` (new, done) | terms, divisions, members, messages, reads, friendships, tasks, check-ins; RLS on, anon revoked |
| `schema.sql` | mirror 007 for fresh installs |
| `lib.js` | `hasV2Schema`, term helpers, task/event/friend token sign+verify, friend-code generator |
| `terms.js` (new) | `GET /api/terms`, `POST /api/terms` (pres), `POST /api/terms/:id/current`, archive |
| `divisions.js` (new) | hubs, join/leave/assign, messages (history, post, pin, delete), SSE stream, unread counts |
| `friends.js` (new) | my pass, lookup by badge/code, request/accept/decline/remove, friends list (shared divisions, mutual events) |
| `tasks.js` (new) | volunteer task CRUD, rotating token/PIN for officers, check-in (online + offline-queued) |
| `events.js` | join token, `GET /events/:id/join-qr`, `POST /events/join` |
| `hours.js` | `POST /hours/batch-review` (approve many / reject with note) |
| `bootstrap.js` / `stats.js` / `people.js` | term filter, divisions, friends/unread counts in bootstrap; term-aware totals |
| `server.js`, `harness.js` | mount new routers (and teach the harness the new tables/routers) |
| `public/index.html` | new tokens + shell (sidebar, bottom nav, skeletons, toasts), Divisions hub + chat, scanner modal, passport, projector views, approvals drawer, term selector, offline queue, jsPDF certificate |
| `v2.js` (new test suite) + `all.js` | API + screen tests for every slice |
| `README.md` | setup order (006 → 007), features, limits |

## Task list (vertical slices; details in `tasks/todo.md`)
- [x] T0 Migration `007_club_v2.sql` (verified on Postgres 16: applies, re-runs, rules hold, anon locked out)
- [x] T1 Schema guard + harness support for v2 tables
- [x] T2 Visual system + desktop sidebar (5 groups, no More)
- [x] T3 Mobile bottom nav + "All pages" sheet + skeletons + toast/busy-button pattern
- Checkpoint A: existing 618 checks green, new shell on desktop/phone/dark
- [x] T4 Divisions hub (join/leave/assign, leads, members, hours, tasks)
- [x] T5 Division chat over SSE (history, post, pin/delete, unread badges, auto-scroll)
- [x] T6 Member pass + friend system (codes, lookup, requests, friends list)
- [x] T7 Unified in-app scanner (camera + manual code) dispatching to friend/event/task
- Checkpoint B: two members can join a division, chat live, scan each other and become friends
- [x] T8 Event join QR (poster/projector) + scan-to-join + My Events
- [ ] T9 Volunteer tasks + rotating 45 s QR/PIN check-in (pending/auto) + confirmation screen
- [ ] T10 Offline queue (localStorage, sync on reconnect, 20-min rule, always pending)
- Checkpoint C: a full event night works end to end, including a Wi-Fi drop
- [ ] T11 Clickable Command Center metrics → approvals drawer (batch approve, reject with note, ? rules)
- [ ] T12 My Passport (tier progress, badges, pass, friends, 1-click jsPDF certificate)
- [ ] T13 Academic terms (selector, term-filtered totals, read-only archive, new term)
- [ ] T14 Docs, README, final browser pass
- Checkpoint D: everything green; ready to push

## Risks
| Risk | Impact | Mitigation |
|---|---|---|
| App deployed before 007 runs | High | `hasV2Schema` guard (T1); v2 UI hidden, 503 names the file |
| SSE on Render free tier (sleep, proxies) | Med | heartbeat, auto-reconnect with `Last-Event-ID`, history fetch on reconnect |
| Offline queue reopens screenshot cheating | Med | 20-min limit, token must be genuine, always pending + flagged for review |
| Navigation rewrite breaks tests that read the nav | Med | keep `<nav class="tabs" role="tablist">` with every `data-t` key inside |
| Term filtering changes totals people know | Med | default = current term; archive is opt-in via the selector; tests on both |
| One 175 KB `index.html` grows further | Low | new code in clearly delimited sections; consider splitting into static JS files later (harness reads the inline script) |

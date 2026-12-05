# Todo: Figma-led redesign

Plan: `tasks/plan.md`. Design contract (7 rules) is in the plan; every design task is checked against it.
Verification command for build tasks: `npm test` (all suites) plus a Playwright screenshot of each changed screen at 1280 px and 390 px,
light and dark, compared with the Figma frame (`get_screenshot`). Design tasks are "done" when the frame screenshot has been reviewed
against the contract and the Figma node ids are recorded in `tasks/design/screens.md`.

## Phase 0: Access and baseline

## [ ] T0 Figma smoke test (go / no-go)
**Description:** Prove this session can create and edit a Figma file on the user's account, and learn the real rate limits, before any design time is spent.
**Acceptance criteria:**
- [ ] A Design file "Interact Club - Redesign" exists in the user's drafts (planKey from `whoami`) and `create_session` succeeds
- [ ] One `use_figma` write (a frame with text) succeeds and `get_screenshot` returns it
- [ ] Rate limits and seat limits are written down; verdict recorded in `tasks/design/README.md`: **Plan A** (continue in Figma) or **Plan B** (HTML prototypes first)
**Verification:** screenshot of the test frame; if any call is refused, the exact error is quoted to the user with the options.
**Dependencies:** none. **Files:** `tasks/design/README.md`. **Scope:** XS

## [ ] T1 Capture "before"
**Description:** Put the current site into Figma so before/after can be compared and so the old structure is available as reference.
**Acceptance criteria:**
- [ ] 6 current screens (public, member home, events, divisions+chat, command center, passport) captured at 1280 and 390 via `html_to_figma` from harness-rendered static HTML
- [ ] They sit on a "00 Before" page, named, and are not edited later
**Verification:** `get_screenshot` of the page shows all six. **Dependencies:** T0 (Plan A). **Files:** a throwaway script in the scratchpad, `tasks/design/screens.md`. **Scope:** S

## Phase 1: Foundations

## [ ] T2 Design contract + tokens in Figma
**Description:** Turn the crest and the contract into variables and styles: palette, type scale, spacing, radius, and a font specimen that proves Mongolian text works.
**Acceptance criteria:**
- [ ] Palette derived from the crest (navy, royal blue, crimson, gold, cream/ink neutrals) as primitives, then semantic variables (surface, ink, band-1..4, accent, success/warn/danger) with **Light and Dark modes**
- [ ] Type scale (display XL to caption) as text styles; display, body, mono and one script face all pass a specimen containing "Өө Үү Мөнхзул Бат-Эрдэнэ" (no fallback glyphs)
- [ ] Spacing (8 px scale) and 3 radii only; 2 elevations at most
- [ ] Token table exported to `tasks/design/tokens.md` (name, light, dark) ready to become CSS variables
**Verification:** screenshots of the Foundations page and the specimen at 2x. **Dependencies:** T0. **Files:** `tasks/design/tokens.md`. **Scope:** M

## [ ] T3 Component library in Figma
**Description:** Build the reusable pieces with variants for desktop and phone, using only CSS-expressible properties.
**Acceptance criteria:**
- [ ] Components: sidebar nav + group header, bottom bar (with raised Scan), page header (display), section band (4 colours), list row, metadata line, status dot, button set (primary/gold/quiet/danger), form field, big stat, tier track, message, QR card, avatar/initials, modal, side drawer, toast, empty state (crest graphic), skeleton
- [ ] Crest graphics (knot, laurel arcs, shield cut-out) as reusable vectors
- [ ] No component uses a drop shadow, gradient or border-heavy card (contract rules 1, 4)
**Verification:** component sheet screenshot; every component checked against the contract list. **Dependencies:** T2. **Files:** none (Figma). **Scope:** L (split in two sessions if needed)

### Checkpoint A: foundations review
- [ ] The user has seen the token sheet, the specimen and the component sheet and approved fonts, palette and the "feel"
- [ ] Changes requested are made before any screen is designed

## Phase 2: All screens (desktop 1440 + phone 390, English + a Mongolian long-text variant)

## [ ] T4 Public page, login, register
**Acceptance criteria:**
- [ ] Hero is type-led (motto at display XL) with crest graphic, live figures set huge, four sectors as colour bands, projects as an open list, EN/MN switch, login/register as the one card
- [ ] Phone version reads top to bottom without horizontal scroll
**Verification:** frames reviewed vs contract; Mongolian variant has no overflow. **Dependencies:** T3. **Scope:** M

## [ ] T5 Member: My impact, My Passport, Certificate, Friends
**Acceptance criteria:**
- [ ] My impact leads with the hours number and the tier as a colour-block progress, not a ring chart in a card; badges as large marks, not a list of chips
- [ ] My Passport, Friends (requests, list, add by code) and the profile card designed
- [ ] Certificate (printed and the PDF drawing) redesigned as one artwork on A4 landscape with crest, ID and seal
**Verification:** frames vs contract. **Dependencies:** T3. **Scope:** M

## [ ] T6 Events & QR
**Acceptance criteria:**
- [ ] Events list and card (metadata line, one status dot), empty state with graphic (no void)
- [ ] Join poster, scanner, tasks manager, rotating-code projector, check-in confirmation, "Queued - will sync" state
- [ ] Door scanner results readable at arm's length on a phone
**Verification:** frames vs contract. **Dependencies:** T3. **Scope:** M

## [ ] T7 Divisions & chat, All pages, bottom bar
**Acceptance criteria:**
- [ ] Division hub with colour identity per division, chat with pinned announcement, unread markers, member list
- [ ] All pages sheet and the phone bottom bar with the raised Scan button
**Verification:** frames vs contract; chat with 30 messages and with 0. **Dependencies:** T3. **Scope:** M

## [ ] T8 Officers
**Acceptance criteria:**
- [ ] Command Center (clickable figures, `?` rules), approvals drawer with batch actions, Overrides, Roster, Treasury ledger (tabular numbers), Terms, Admin panel
- [ ] Data screens stay calm: fewer colours than the public pages, but the same type scale
**Verification:** frames vs contract. **Dependencies:** T3. **Scope:** L (two sessions)

## [ ] T9 States and dark mode
**Acceptance criteria:**
- [ ] Loading skeletons, cold-start message, errors, toasts, archive banner, 403/empty states
- [ ] Every screen checked in Dark mode (variable mode switch only, no redraw)
**Verification:** screenshots of each state in both modes. **Dependencies:** T4-T8. **Scope:** M

### Checkpoint B: full design approval
- [ ] The user has reviewed all screens in Figma (comments resolved) and says "build it"
- [ ] `tasks/design/screens.md` lists every screen with its Figma node id and export

## Phase 3: Build

## [ ] T10 Tokens, fonts, base components in CSS
**Acceptance criteria:**
- [ ] `get_variable_defs` values become CSS variables (light + `prefers-color-scheme: dark`); fonts loaded with `display=swap` and Cyrillic subset
- [ ] The dead base stylesheet is removed; `e2e-spec.js:32-34` assertions rewritten to the new tokens with a note in the commit message
- [ ] Buttons, form fields, status dot, metadata line, section band, list row, big stat exist as CSS classes
**Verification:** `npm test` green; screenshot of a token/component test page equals the Figma component sheet. **Dependencies:** Checkpoint B. **Files:** `public/index.html`, `e2e-spec.js`. **Scope:** M

## [ ] T11 Shell
**Acceptance criteria:** sidebar/bottom bar/page header/section bands match Figma; all `data-t`/`data-act` hooks unchanged; Scan raised button works.
**Verification:** `npm test`; screenshots of 4 role views at 1280 and 390. **Dependencies:** T10. **Scope:** M

## [ ] T12 Public page + auth
**Acceptance criteria:** matches T4 frames in EN and MN; login/register behaviour and the EN/MN toggle unchanged.
**Verification:** `npm test` (e2e login tests); screenshots vs frames. **Dependencies:** T11. **Scope:** M

### Checkpoint C: first slice reviewed on a real phone
- [ ] Branch pushed; the user opens it on their phone and approves the direction in code (not only in Figma)

## [ ] T13 Member screens + certificate
**Acceptance criteria:** My impact, Passport, Friends, Certificate match frames; the PDF drawing code uses the new type and colours and still renders Mongolian names.
**Verification:** `npm test`; download a PDF with a Cyrillic name and inspect it. **Dependencies:** C. **Scope:** M

## [ ] T14 Events & QR screens
**Acceptance criteria:** events, join poster, scanner, tasks manager, projector, confirmation and offline states match frames; rotating code and PIN unchanged.
**Verification:** `npm test`; the Chromium fake-camera scan and offline run still pass. **Dependencies:** C. **Scope:** M

## [ ] T15 Divisions & chat
**Acceptance criteria:** hubs and chat match frames; live chat between two browsers still works; unread badges unchanged.
**Verification:** `npm test`; two-window live chat run. **Dependencies:** C. **Scope:** M

## [ ] T16 Officer screens
**Acceptance criteria:** Command Center, drawer, Overrides, Roster, Treasury, Terms, Admin panel match frames; every officer action still works.
**Verification:** `npm test` (all existing officer tests); screenshots vs frames. **Dependencies:** C. **Scope:** L (two sessions)

## [ ] T17 Polish
**Acceptance criteria:**
- [ ] Motion limited to 3 subtle transitions, all off under `prefers-reduced-motion`
- [ ] Contrast >= 4.5:1 on body text in both modes; keyboard path through nav, menus and dialogs works
- [ ] Mongolian long-text pass on every screen: no clipping or overflow
- [ ] README "Look and feel" rewritten; `tasks/design/` holds token table, node ids, before/after screenshots
**Verification:** `npm test`; side-by-side screenshot sheet for all screens. **Dependencies:** T13-T16. **Scope:** M

### Checkpoint D: ready to push
- [ ] All tests green; screenshots match Figma; the user approves; then push to the branch and (when told) to `main`

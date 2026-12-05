# Implementation Plan: Figma-led redesign ("warm and youthful", typographic, not boxy, not AI-looking)

Source spec: the user's request of 2026-12-05 ("it still feels boxy and like ai made, can you use Figma to make the site look so good?").
Decisions confirmed with the user: **direction = warm and youthful**; **no photography, typographic and graphic**; **design the
whole app before any code**; **try the user's Figma drafts first**. Previous plan archived in `tasks/archive/`.

## Overview
Today every screen is the same recipe: white rounded cards on beige, a chip row on everything, a 15-link text sidebar, a ring
chart and "Welcome back" header. It is tidy but anonymous. The plan: design the whole app in Figma first (foundations, components,
every screen at desktop and phone, English and Mongolian), get the user's approval in Figma, then rebuild the CSS and markup to
match, one vertical slice at a time, keeping all 731 tests green.

## Diagnosis (from screenshots of the current site)
| What reads as "AI-made / boxy" | Where |
|---|---|
| Everything is a white rounded card of the same radius and weight, sometimes cards inside cards | all screens |
| Chip soup: 3-5 pills per object ("Community & Partnership", "Out-of-school", "Live code", "Active now") | Events, hubs |
| Template dashboard header: ring chart + "Welcome back" + tier boxes | My impact |
| One heading size and weight (15 px bold) for every section: no typographic drama | everywhere except the public hero |
| Text-only sidebar of ~15 equal links | desktop shell |
| Blue + gold on beige: generic palette that ignores the crest's navy, crimson and gold | everywhere |
| Big empty void next to one small card | Events with one event |

## Design contract (what "not boxy, not AI" means, so it can be checked)
1. **Colour fields, not cards.** Pages are built from full-width colour bands (cream, crest blue, gold, crimson) and open type.
   A bordered/elevated card is allowed only for things you act on inside a band (a form, a QR, a chat), at most one level deep.
2. **One metadata line, not chips.** Plain "Dec 12 · Bayanzurkh · 3 h" text; status is a coloured dot + one word. Max one pill per object.
3. **Type does the hierarchy.** Display type at 4x body size on every page header; numbers (hours, ₮, levels) set huge. Real scale,
   not 15 px bold.
4. **Graphic language from the crest, not icons or stock shapes.** The endless-knot ornament, shield, laurel arcs and the crest's
   rings, drawn large and cropped, as section backgrounds and empty states. No icon grids, no gradients, no glow, no glass.
5. **Warm and youthful** = rounder shapes, colour-blocked sections, hand-set accents (one script face used sparingly, for a name or a
   motto), playful but exact spacing. Still readable by officers: data screens stay calm.
6. **Mongolian first-class.** Every display and body face must have full Cyrillic including Ө ө Ү ү; every screen is checked with the
   longer Mongolian strings.
7. **Navigation keeps the five groups** (Dashboard · Divisions & Chat · Events & QR · Roster & Approvals · My Passport) but looks
   designed: large labels, colour-coded group markers, active state as a colour block.

## How Figma fits
| Step | Figma tool | Output |
|---|---|---|
| Create + verify access | `whoami`, `create_new_file`, `create_session`, one tiny `use_figma` write | file URL, proof writes work |
| Foundations | `use_figma` (variables with Light/Dark modes, text styles) | tokens page + specimen |
| Components and screens | `use_figma` (Plugin API JS) + `get_screenshot` for checks | frames at 1440 and 390 |
| Review | the user comments in Figma; I read changes back with `get_screenshot` / `get_design_context` | approved designs |
| Build | `get_variable_defs` (tokens -> CSS variables), `get_design_context` (measurements, spacing, colour) | CSS matching the frames |
| Verify | `get_screenshot` of the frame vs a Playwright screenshot of the page | side-by-side per screen |

The site is vanilla HTML/CSS/JS in template strings, not React: Figma's generated code is used as a **measurement reference**,
never pasted.

## Architecture decisions
- **Tokens first.** Figma variables (primitives -> semantic: surface, ink, accent-1/2/3, band-*, radius, space, type) become CSS custom
  properties of the same names; dark mode is a Figma variable mode, not a second design.
- **Keep every hook.** All `data-act`, `data-t`, ids, class names the JS/tests use stay; restyling is CSS plus markup *around* them.
- **No new dependencies.** Fonts via the existing Google Fonts link (display face + Inter-class body + JetBrains Mono + a script face).
- **Tests that pin the old look are updated deliberately.** `e2e-spec.js:32-34` asserts specific old CSS strings (`--bg:#191A1E`,
  `--line:#2E323A`, the `theme-color` meta, `.tile b{font-family:var(--f-mono)`, `.bal{...}`, `.role-card.full{opacity:.45}`). The dead
  ~290-line base stylesheet at the top of `public/index.html` exists only to satisfy them. These assertions are rewritten to test the
  new tokens in the same commit as the change, with a note; never deleted silently.
- **Slice the build by user journey** (public, member, events, divisions, officers), each leaving the app working and tested.

## File-by-file (build phase)
| File | Change |
|---|---|
| `public/index.html` | new tokens, fonts, shell, section bands, components, per-screen markup/CSS; dead base CSS removed |
| `public/` | new graphic assets as inline SVG or small SVG files (knot, laurel, shield cut-outs); favicon if redrawn |
| `e2e-spec.js`, `grants.js`, `v2-spec.js` | update assertions that read old CSS or exact markup; add checks for the new shell |
| `README.md` | "Look and feel" section: tokens, fonts, how Figma maps to CSS |
| `tasks/design/` (new) | exported decisions: token table, screen list with Figma node ids, before/after screenshots |

## Task list (details and acceptance criteria in `tasks/todo.md`)
### Phase 0: Access and baseline
- [ ] T0 Figma smoke test: create the file, write one frame, screenshot it; confirm rate limits allow a full build (fail fast)
- [ ] T1 Capture "before": current screens into the Figma file (reference + before/after)
### Phase 1: Foundations
- [ ] T2 Design contract + tokens in Figma (palette from the crest, type scale, Cyrillic specimen, Light/Dark modes)
- [ ] T3 Component library in Figma (nav, headers, bands, rows, stats, tier track, chat, QR card, forms, modal/drawer, toast, empty states)
### Checkpoint A: user reviews foundations in Figma and picks fonts/palette (no screens yet)
### Phase 2: All screens in Figma (desktop 1440 + phone 390, English + Mongolian)
- [ ] T4 Public page, login, register
- [ ] T5 Member: My impact, My Passport, Certificate (incl. PDF), Friends
- [ ] T6 Events & QR: events, join poster, scanner, tasks manager, projector, confirmations, offline queued
- [ ] T7 Divisions & chat, All pages sheet, bottom bar
- [ ] T8 Officers: Command Center + drawer, approvals/overrides, roster, treasury, terms, admin panel
- [ ] T9 States: loading, empty, error, toasts, archive banner, dark mode pass
### Checkpoint B: user approves the full design in Figma
### Phase 3: Build (each slice: CSS/markup -> tests green -> Playwright screenshot vs Figma frame -> commit)
- [ ] T10 Tokens, fonts, base components in CSS; dead base CSS removed; pinned-CSS tests updated
- [ ] T11 Shell: sidebar / bottom bar / page headers / section bands
- [ ] T12 Public page + login/register
### Checkpoint C: first live slice on the branch, user reviews on a real phone
- [ ] T13 Member screens + passport + certificate (PDF drawing matches new look)
- [ ] T14 Events & QR screens
- [ ] T15 Divisions & chat
- [ ] T16 Officer screens
- [ ] T17 Polish: motion, contrast and keyboard checks, Mongolian overflow, dark mode, README
### Checkpoint D: all tests green, screenshots side by side with Figma, ready to push

## Dependency graph
```
T0 access ──► T1 before ──► T2 tokens ──► T3 components ──► [A] ──► T4..T9 screens ──► [B]
                                  │                                                     │
                                  └───────────────► T10 CSS tokens ◄────────────────────┘
T10 ──► T11 shell ──► T12 public ──► [C] ──► T13..T16 (independent slices, any order) ──► T17 ──► [D]
```

## Risks and mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| **Figma seat/rate limits.** whoami shows a **View** seat on a Starter team. As I understand Figma's published MCP limits, View/Collab seats and Starter plans get only a handful of tool calls per month, and View seats may not edit files at all. A full design takes hundreds of calls. | **High** | T0 is a go/no-go test (create file, one write, read limits). If it fails the user either moves to a Full seat on a paid plan (or a plan with Full seat) and I continue, or we use **Plan B**: design as high-fidelity HTML pages in the repo (same contract, same checkpoints, screenshots for approval), and import them into Figma later with `html_to_figma` for review. |
| Display font lacks Cyrillic (Ө Ү) and falls back, looking inconsistent in Mongolian | High | T2 specimen tests every face with Mongolian text before anything is designed; pick only faces that pass |
| "Warm and youthful" drifts childish or becomes AI-slop (gradients, blobs, stock emoji) | Med | Design contract rules 1-5; Checkpoint A before any screens; graphic shapes only from the crest |
| No photos, so pages can feel empty | Med | Type scale + colour bands + crest-derived graphics designed as the hero element (T3/T4), checked at Checkpoint A |
| Tests pin the old CSS and exact markup | Med | Update assertions with the change and explain; keep all ids/data-attributes |
| 250 KB single HTML file gets harder to edit | Low | Remove ~290 dead lines in T10; keep new CSS in labelled sections; no file split (harness reads the inline script) |
| Figma frames drift from what CSS can do (blur, odd radii) | Low | Components designed with CSS-expressible properties only; T10+ compare screenshots per slice |

## Open questions
1. Figma plan: is a **Full seat** available (school/club plan, education plan, or a free personal team)? Decides Plan A vs B at T0.
2. Which script/accent face feels right for the "hand-set" touch (candidates chosen in T2 from fonts with Cyrillic)?
3. Should the crest be redrawn as a clean vector (the current one is a raster crop of an AI-style badge) for headers, certificate and favicon?

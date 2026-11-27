# Hours

Calm, editorial, self-hosted task + calendar + habit + time-tracking app. Replaces TickTick. Targets macOS, Windows, web (PWA), Android. iOS not planned.

Full spec: `design/brief/Hours-Detailed-Project-Brief.md`. Brief wins on any conflict with this file. Read it before big features.
Screens: `design/designs/*.html` (open in browser). Logos: `design/logo/`. Design-canvas sources: `design/source/`.

## Principles (enforce in every change)

- Today readable at a glance. Table of contents, not checkbox wall.
- Type is hero. Day summarised as a sentence. Large light type.
- Category colour used only on names, dots, day line. Nowhere else.
- Nothing shouts. No red overdue, no badges, no emoji, no gradient washes, no pop-ups on ambient screen. Done items go quiet, not gone.
- One tap / one line to add, complete, log.
- Assistant proposes, user confirms. Nothing changes without confirm.
- AI optional. Every feature has rule-based fallback. AI off = AI-only controls hidden, not greyed.
- Self-hosted. Full export anytime. Secrets never leave server.
- Contrast ≥ 4.5:1 (3:1 only large quiet text). Touch targets ≥ 44 px.

## Stack

One TypeScript codebase. Shared types, sync logic, quick-add parser across client and server.

- Client: React + TypeScript. Local SQLite on every device (native plugins; WASM in browser). Local-first, works offline.
- Desktop: Tauri (tray, global Ctrl/Cmd K, notifications, OS keychain, launch at startup).
- Android: Capacitor + native Kotlin (Jetpack Glance widgets, exact alarms, on-device speech, Keystore).
- Web: same app as PWA, served by Hours server.
- Server: Bun + Hono API and CLI, Postgres (row-level security as second guard), Caddy HTTPS, Docker Compose on VPS.
- Parser: chrono + own grammar. Recurrence: RRULE. Fonts: Inter Tight, Newsreader — bundled, never CDN.
- Clients never call Google directly. Server owns calendar sync and, by default, AI calls.

## Data and sync rules

- Every record owned by exactly one user. Every query and sync scoped to signed-in user.
- Syncable records carry `id` (ULID), `updated_at` (hybrid logical clock), `deleted` (soft delete).
- Sync: `POST /sync/push`, `GET /sync/pull?cursor=`. Server keeps latest value per field by HLC.
- User, Session, Google tokens, AIKey: server only. Never synced, never exported.
- Task state derived from date/time fields: Inbox, Someday, This week, Today anytime, Today by time, Scheduled.
- "at 4" = start time (block on day line). "by 6" = deadline.
- Only Scheduled tasks can sync to Google. Sync resolution: task → project → category → user setting (default off).
- Hours never edits a Google event it did not create.
- Reminders scheduled locally on device from synced data, so they fire with server down.

## Accounts

No sign-up, no email, no SMTP, no admin panel. Owner uses CLI inside container:
`hours user add|reset-password|list|remove <email>`. argon2id hashes. Starting password must change at first sign-in. Reset revokes all sessions.

## Themes

Paper, Ink, Study. One layout, one component set. Only colours change, plus Newsreader serif in Study. Tokens in brief § Design system. Match `design/designs/` screens exactly.

## Build order

1. Foundations: shared types/schema, server stack, accounts + CLI, sync, desktop + web shells.
2. Today + capture: categories, projects, tasks, Today page, quick-add parser, defaults/chips, command bar, Paper + Ink.
3. Google sync.
4. Week, Inbox, projects, task detail, recurrence, carry-over.
5. Habits + reminders, ambient mode.
6. Android.
7. Time entries, Close the day, Review, Study theme.
8. Assistant + import/export/backups.

## Repo layout

- `design/` — read-only design package (brief, screens, logos, sources). Do not edit; copy assets out when needed.

## Working style

- Answer and write in caveman mode: terse, technical substance kept, fluff cut.
- Code, comments, commits, docs: normal clear English.

# Hours

Calm, editorial, self-hosted task + calendar + habit + time-tracking app. Replaces TickTick. Targets macOS, Windows, web (PWA), Android. iOS not planned.

Full spec: `design/brief/Hours-Detailed-Project-Brief.md`. Brief wins on any conflict with this file, except the decisions listed under "Decisions". Read it before big features.
Screens: `design/designs/*.html` (open in browser; inline styles are the spec). Logos: `design/logo/`. Design-canvas sources: `design/source/`.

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

## Decisions (override brief)

- Theme is per device, stored in `localStorage["hours.theme"]`, never synced. Default `system`: Paper when OS light, Ink when OS dark. Study (dark academia, brown) is opt-in on any device. Choices: `system | paper | ink | study`.
- Client local store is IndexedDB (via `idb`), not SQLite, in every shell (browser, Tauri webview, Capacitor webview).
- Server stores every synced entity in one `records` table (jsonb `data` + per-field `clocks`), not one table per entity.
- Minimum password length 12 (matches SignIn design).
- Categories own calendars: `Calendar.category` (at most one category per calendar). A category's events take its colour and hours; its `default_calendar` must be one of its own calendars and two_way/to_google. Set via `PATCH /api/calendars/:id {category}`.
- Category detail is not in main nav. Opens from: Projects category heading, any category chip/dot, Review "Where the hours went", filter pills (right-click / long-press), command bar ("go to Work"), Settings › Categories rows.
- Android tablets are first-class: layout switches on width, not device type. ≤ 720 px = compact phone layout; wider (tablets, foldables, large phones in landscape) = desktop layouts.
- Ambient display (desktop + tablet): fullscreen, keep-awake, touch actions, burn-in drift (few px every few minutes), night dimming + theme by time of day (overrides the device theme only while ambient is open), quiet reminder line + soft chime, optional start on charge (DreamService) / start on launch. Settings › Ambient display holds these (per device).
- Time zones / travel: timed tasks carry `time_zone` (zone they were made in) and shift when you travel; `time_zone: null` = floating (same clock time anywhere). Habits and their reminders are wall-clock. Google meetings are instants (`event.start_at/end_at`). Devices show tasks and meetings converted to their own zone via store read transforms, and a task write hook keeps date/times/zone consistent (`apps/web/src/data/timezone.ts`); use `store.getRaw` for stored values. The actively used device writes `settings.time_zone` (used for floating tasks pushed to Google). Compare zones with `sameZone()`.
- Notifications can be paused per device (`apps/web/src/data/devicePrefs.ts`), so only one device reminds you.
- Breathers: `breaks` (date ranges, pause or lighter) live on each habit and recurring task; `settings.breather` holds the current one's dates. Rules in `packages/shared/src/breaks.ts`. To show or measure one day, use `habitOn(h, day)`; pass the stored habit to anything spanning days (streaks, months). Paused recurring tasks are hidden by `isTaskPaused` and move to their next usual day on return.
- TickTick import is optional (milestone 9, after the assistant). Never an onboarding step; at most an "Import" link in Settings › Data.

## Layout

```
packages/shared   types, HLC, sync merge, quick-add parser, recurrence, habits, day sentence, theme tokens (bun test)
apps/server       Bun + Hono API, CLI, migrations (Postgres, RLS)
apps/web          React 19 + Vite + wouter; the one UI for web, desktop and Android
apps/desktop      Tauri shell (wraps apps/web build)
apps/android      Capacitor shell + native Kotlin (widgets, alarms, speech)
deploy/           Dockerfile, docker-compose.yml (prod), docker-compose.dev.yml, Caddyfile
design/           design package. Brief is editable on request; screen designs read-only.
```

## Commands

Operations (accounts, wipe data, deploy to Dokploy, app builds): see `docs/OPERATIONS.md`.


- `bun install` — all workspaces.
- `bun run db:up` — dev Postgres on :5432 (app role `hours`/`hours`, non-superuser so RLS applies).
- `bun run dev:server` — API on :8787 (runs migrations on start).
- `bun run dev:web` — Vite on :5173, proxies `/api`.
- `bun test packages/shared apps/server` — unit + integration tests (server tests skip if Postgres down).
- `bunx tsc --noEmit -p apps/web` / `-p apps/server` / `-p packages/shared` — typecheck.
- Desktop: `cargo check -j 2 --manifest-path apps/desktop/src-tauri/Cargo.toml`; dev/build steps in `apps/desktop/README.md`.
- Android: needs JDK 21. `cd apps/android/android && ./gradlew --no-daemon --max-workers=2 assembleDebug` (see `apps/android/README.md`). Native bridge for both shells: `apps/web/src/native/bridge.ts`, wired by `apps/web/src/app/NativeHost.tsx`.
- `bun scripts/hours-admin.ts list|add|reset-password|remove <email>` — manage accounts on a deployed server over HTTPS (needs `HOURS_ADMIN_TOKEN` on the server and `~/.hours-admin.json` locally).
- `bun apps/server/src/cli.ts user add <email>` — create account locally (prod: `docker compose exec server hours user add <email>`).

## Stack and data rules

- One TypeScript codebase. Shared logic lives in `packages/shared`, imported as `@hours/shared`. Pure functions, no DOM.
- Every record owned by exactly one user. Every query/sync scoped to signed-in user; server sets `app.user_id` per transaction (`asUser`) for RLS.
- Syncable records: `id` (ULID), `updated_at` (HLC string), `deleted` (soft delete). Entity names in `packages/shared/src/types.ts` (`EntityMap`).
- Sync: `POST /api/sync/push {changes}`, `GET /api/sync/pull?cursor=`. Per-field LWW by HLC. Server writes go through `serverWrite()` in `apps/server/src/sync.ts`.
- Server-owned entities (clients read-only): `calendar_account`, `calendar`, `event`.
- User, Session, Google tokens, AI keys: server only (`users`, `sessions`, `secrets` tables). Never synced, never exported.
- Task state derived from fields: Inbox, Someday, This week (`week` = Monday date), Today anytime, Today by (`due_time`), Scheduled (`start_time`).
- "at 4" = start time. "by 6" = deadline. Hour without am/pm: 1–7 → pm, 8–11 → am.
- Only Scheduled tasks sync to Google. Resolution: task → project → category → user setting (default off). Hours never edits Google events it did not create.
- Reminders scheduled locally on each device from synced data.

## Web client conventions

- Screens: `apps/web/src/screens/<Name>.tsx`, wrapped in `<AppShell>`. Routes in `src/app/App.tsx`.
- Data: read with `useAll(entity)` / `useRecord(entity, id)` from `src/data/store.ts`; write with `store.create/update/remove/batch`. Domain logic in `src/data/actions.ts` or a new `src/data/<area>.ts`.
- Day agenda model: `useDay(date, filter)` in `src/data/day.ts`.
- UI state: `useUI()` (`filter`, `openTask(id)`, `setCommandOpen`, `now`), `useIsPhone()` (≤ 720 px). Theme: `useTheme()` (`name`, `tokens`, `study`, `colour(categoryColour)`).
- Colours only via CSS variables (`var(--ground|surface|text|quiet|rule|border|done|done-dot|open-ring|accent-rule|work|personal)`) or `useTheme()`. Never hard-code a theme hex in a screen. Category colour via `colour(category.colour)`.
- Display type uses `className="serif"` (Inter Tight normally, Newsreader in Study). Study also: uppercase tracked labels, double rules, Roman numerals, italic quiet lines, spelled-out small numbers.
- Shared primitives: `AppShell`, `AddBar`, `Chips`, `DayLine`, `SoftCircle`, `HabitStrip`, `Mark`, icons in `components/icons.tsx`. Global classes in `src/styles.css` (`pill`, `chip typed|default`, `btn primary`, `round-btn`, `icon-btn`, `input`, `field`, `card`, `proposal`, `panel`, `dialog`, `scrim`, `label`).
- Phone layouts: same screens, responsive at ≤ 720 px, matching the `Phone*.html` designs.

## Build order

1. Foundations ✓ 2. Today + capture ✓(Today, add bar, parser) 3. Google 4. Week, Inbox, projects, task detail, recurrence, carry-over 5. Habits + reminders, ambient 6. Android 7. Time, Close the day, Review, Study 8. Assistant + import/export/backups 9. Optional: TickTick import.

## Working style

- Reply in caveman mode: terse, technical substance kept, fluff cut.
- Code, comments, commits, docs: normal clear English.

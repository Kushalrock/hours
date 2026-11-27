---
title: "Hours — Detailed Project Brief"
date: "27 November 2026"
---

Hours is a calm, editorial, self-hosted task, calendar and habit manager for macOS, Windows, web and Android. This brief is the full specification for building it. Live version: local design package

# Summary and vision

Hours replaces TickTick with something calmer and more beautiful: tasks, calendars, habits and time tracking in one place, designed to be left open on a second monitor all day. The name comes from the medieval *Book of Hours*, which organised each day into its hours; the app is about your hours, planned and spent.

**Who it is for.** One person first, the owner of the server, plus a few friends who each get a completely separate Hours on the same server. There is no collaboration of any kind.

| Principle | What it means in practice |
| --- | --- |
| At a glance | Today's tasks are visible in one look, laid out like a table of contents, never a wall of checkboxes |
| Type is the hero | The day is summarised as a written sentence; large, light typography carries the interface |
| Colour means context | Each category owns one colour, used on names, dots and the day line, nowhere else |
| Nothing shouts | No red overdue states, no badges; finished things go quiet instead of vanishing |
| Few taps | Adding, completing and logging habits take one tap or one line of text |
| You stay in control | The assistant always proposes; nothing changes until you confirm |
| AI is optional | Every feature has a plain, rule-based version; AI can be switched off entirely |
| Your data, your server | Self-hosted, full export at any time, no third-party accounts beyond Google and an optional AI provider |

# Users, platforms and accounts

One codebase runs on four platforms against one self-hosted server; each person on that server has a completely separate Hours.

| Platform | Shell | Role |
| --- | --- | --- |
| Windows | Tauri | The ambient screen left open all day; tray icon, global Ctrl K |
| macOS | Tauri | Main working machine; global Cmd K, menu bar, notifications |
| Web | Browser, installable PWA | Full app anywhere, served by the Hours server |
| Android | Capacitor + native Kotlin | Phone and tablet app, home-screen widgets, voice capture, exact-time reminders, always-on ambient display on tablets |

iOS is not planned.

**Android tablets are first-class.** Tablets use the desktop layouts (the same responsive screens as web and desktop) in landscape and portrait; phones keep the compact layouts. The switch is based on screen width, not device type, so foldables and large phones work too.

**Accounts**

- The server owner creates accounts with the server's command-line tool and a starting password, then sends that password to the person directly.
- At first sign-in, the person must choose their own password before using the app.
- There is no sign-up, no invite link, no admin panel and no email of any kind, so no SMTP server is needed.
- A forgotten password is reset by the owner with the same tool (or directly in the database); the reset signs the person out everywhere and asks them to choose a new password again.
- Each person sees their signed-in devices, can sign any of them out, change their password, or delete their account and all its data.
- Each person adds their own AI key if they want the assistant; nothing is shared between people.

| Command | Effect |
| --- | --- |
| `hours user add <email>` | Creates the account with a starting password; marks it "must change at first sign-in" |
| `hours user reset-password <email>` | New starting password, ends all sessions, must change again |
| `hours user list` | Accounts and when each was last seen |
| `hours user remove <email>` | Deletes the account and all its data |

The tool runs inside the server container (`docker compose exec`). It hashes passwords properly and clears sessions in one step, which is safer than editing the database by hand.

# Data model

Every record belongs to exactly one user. Every syncable record also carries an `id` (ULID), `updated_at` (a hybrid logical clock value for cross-device ordering) and `deleted` (soft delete for sync).

| Entity | Fields | Notes |
| --- | --- | --- |
| User | email, password_hash (argon2id), must_change_password, created_at, last_seen_at | Server only, never synced to devices |
| Session | user, device_name, platform, created_at, last_used_at | One per signed-in device |
| CalendarAccount | user, google_email, tokens (encrypted, server only) | One per connected Google account |
| Calendar | account, google_id, name, colour, sync_mode (two_way, from_google, to_google, off), visible, category (optional) | Sync mode chosen at setup; belongs to at most one category |
| Category | name, colour, default_calendar, sync_tasks (on, off, inherit), working_hours, quiet_weekends, order, archived | Work and Personal created at setup; owns any number of calendars; default_calendar is one of them |
| Project | name, category (optional), calendar_override, sync_tasks (on, off, inherit), due_date, notes, order, archived | |
| Task | title, notes, state, date, start_time, due_time, duration, project, category, priority (none, low, medium, high), tags, sync_to_calendar (on, off, inherit), google_event_id, recurrence (RRULE), completed_at, carried_over_from, order | See task states |
| Subtask | task, title, done, order | One level only |
| Reminder | target (task or habit), kind (relative, absolute, interval, slot_follow_up), offset or time, repeat_until_done | |
| Meeting link | google_event_id, calendar, project | Links a Google event to a project inside Hours only |
| Habit | name, category, kind (counter or slots), target, slots (times), schedule (daily, weekdays, X per week), reminder settings, archived | |
| HabitLog | habit, logged_at, count, slot | One row per check-in |
| TimeEntry | task (optional), project, category, start, end, source (planned, timer, added), reviewed | Planned entries come from scheduled tasks and meetings |
| DayClose | date, closed_at | Marks a day as reviewed |
| Settings | default_calendar, default_category, default_project, undated_goes_to, default_duration, default_reminder, sync_new_tasks, entry_point_rules, theme, quiet_hours, AI settings | Per user; secrets stored separately |
| AIKey | provider, base_url, key (encrypted) | Server side, never exported |

# Task states and scheduling

Every task is in exactly one of six states, derived from its date and time fields.

| State | Set by | Shows on |
| --- | --- | --- |
| Inbox | No date, not parked | Inbox only |
| Someday | Explicitly parked | Someday list |
| This week | A week with no day | Week tray; one quiet line on Today |
| Today, anytime | Today, no time | Today, "Anytime today" |
| Today, by a time | Today with a due time ("by 6") | Today, "Anytime today", sorted first and marked |
| Scheduled | Date and start time ("at 4") | Today agenda and day line; Week |

**"At" and "by".** "At 4" is a start time and gives the task a block on the day line. "By 6" is a deadline: the task can happen any time before, and the assistant or Find a slot can turn it into a real block.

**Carry-over.** At the start of a new day, unfinished tasks from yesterday that were Today or Scheduled move to today under a quiet "carried over" line. They are never shown in red. Close the day can also move them deliberately.

**Recurring tasks.** Defined with RRULE: fixed schedules or "every X days after done". Completing one creates the next occurrence; skipping is possible. Recurring tasks are different from habits, which are logged rather than completed.

**Ordering on Today.** Scheduled items by time; then "by" tasks by deadline; then anytime tasks by priority, then manual order.

# Calendar sync

Each Google calendar has its own sync mode, and tasks stay out of calendars unless someone turns sync on.

| Mode | Google events into Hours | Hours tasks into Google | Can be a default calendar |
| --- | --- | --- | --- |
| Two-way (default) | Yes | Yes | Yes |
| From Google | Yes | No | No |
| To Google | No | Yes | Yes |
| Off | No | No | No |

Sync modes are asked during onboarding for every calendar and are changeable in Settings › Calendars.

**Categories own calendars.** Each Google calendar belongs to at most one category, and a category can own several, for example Work owns "Work", "Focus blocks" and "Team out of office", and Personal owns "Personal" and "Birthdays".

- Events from a category's calendars take that category's colour and count towards its hours in Review and Category detail.
- One of the category's calendars is its default calendar: the one synced tasks are written to. It must be Two-way or To Google. The others can use any sync mode, usually From Google.
- Projects can still override the calendar, for example Exo app tasks go to "Focus blocks".
- Which category each calendar belongs to is set during onboarding, in Settings › Calendars and in Category detail.

**Should a task sync?** Only timed tasks (Scheduled) can sync. The answer comes from the first level that sets it: the task's own toggle, then its project, then its category, then the user's "Put new tasks on the calendar" setting. That setting is **off by default**; each user can turn it on if they want everything synced.

**Which calendar?** The first that is set: the task's calendar, the project's calendar override, the category's default calendar, then the user's default calendar. The default calendar is required and must be Two-way or To Google.

**Two-way behaviour for tasks Hours created**

- Moving or resizing the event in Google moves the task in Hours.
- Completing the task marks the event done (title prefix) or deletes it, by setting.
- Deleting the event in Google unschedules the task back to Today, anytime; it is not deleted.
- Turning sync off for a task removes its event.

**Meetings** (events Hours did not create) can be linked to a project inside Hours only. Hours never edits an event it does not own; the assistant says so and offers to draft a message instead.

**Conflicts.** The server keeps the latest change per field, using the cross-device clock. When a change from one side overwrites the other, a quiet note appears on the task.

**How it runs.** Google sync runs on the server, which holds each user's Google sign-in, subscribes to push notifications for changes, and falls back to polling every few minutes.

# Capture and defaults

Adding a task is one line of text or one sentence of speech; what was typed becomes solid chips, and anything filled in from defaults becomes dashed chips you can tap to change.

| You type | Result |
| --- | --- |
| `tomorrow at 4` | Scheduled, tomorrow 4:00 pm |
| `by 6` | Today, deadline 6:00 pm |
| `fri 10-11:30` or `for 90 min` | Start and duration |
| `this week` / `someday` | This week / Someday state |
| `every monday`, `every 3 days after done` | Recurrence (RRULE) |
| `#health` | Tag |
| `/exo` | Project (fuzzy match), which also sets its category |
| `!high` or `!!` | Priority |
| `remind 15m` | Reminder 15 minutes before |

When the parser cannot make sense of a line, and the assistant is on, the line goes to a small model; the result still appears as chips to confirm.

**Where you can add from**

- **Desktop:** the add bar on every page and the global command bar (Ctrl or Cmd K), which also searches, runs commands and asks the assistant.
- **Android:** the quick-add sheet from the + in the app or the widget, the app-icon long-press shortcut, and notifications.
- **Voice (Android):** on-device speech recognition feeds the same parser. One sentence can become several tasks, each shown as a chip row to confirm in one tap.

**Defaults (Settings › New tasks)**

| Setting | Default | Rule |
| --- | --- | --- |
| Default calendar | Chosen at setup | Required; Two-way or To Google only |
| Default category | None | Optional |
| Default project | None | Optional; only projects in the default category |
| When there is no date | Inbox | Or Today, anytime |
| Length of a timed task | 30 minutes | When a time has no duration |
| Reminder | 15 minutes before | Added to timed tasks |
| Put new tasks on the calendar | Off | Each user can turn it on |

**What wins, strongest first**

1. What you typed.
2. Where you added from: inside a project, a category page or a day in Week fills those in.
3. Rules per entry point, for example "desktop command bar on weekdays 9–6 defaults to Work".
4. The defaults above.

**Per-category settings.** Working hours (the assistant plans that category only inside them) and "quiet on weekends" (hides the category from Today on Saturday and Sunday).

# Habits and reminders

Habits are logged, not completed, and their reminders stay quiet when they are not needed.

| Kind | Example | Logging | Streak counts a day when |
| --- | --- | --- | --- |
| Counter | Water, 8 a day | +1 per tap | The target is reached |
| Slots | Meds at 9, 2 and 9 | One tap per slot | Every slot is logged |

Schedules: daily, chosen weekdays, or X times a week (the streak then counts weeks). Habits stay off the calendar.

| Reminder type | For | Behaviour |
| --- | --- | --- |
| Relative | Tasks | "15 min before", "1 hour before" |
| Absolute | Tasks | "Friday 9 am" |
| Repeat until done | Important tasks | Every X minutes until completed or snoozed |
| Interval | Counter habits | A window and rhythm ("every 90 min, 9 am–9 pm"); skips right after a log; stops once the target is met; optionally quiet during meetings |
| Slot | Slot habits | At each slot; optional follow-up 15 or 30 minutes later if not logged |

**Notifications you act on.** Buttons on the notification itself: +1, Took it, Done, Snooze 30 min. On the desktop ambient screen a reminder is a quiet line of text with a +1 button, never a pop-up.

**Quiet hours** silence everything. Optional summaries: a morning "your day", an evening wrap-up that leads into Close the day, and a Sunday review nudge.

**Scheduling.** Reminders are scheduled locally on each device from synced data (exact alarms on Android), so they fire even when the server is unreachable.

# Time tracking, Close the day and Review

Planned blocks count as time spent automatically; an optional evening check-in corrects them, which makes planned vs actual meaningful.

| Source | Created when | Typical use |
| --- | --- | --- |
| Planned | A task is scheduled, or a meeting is on a visible calendar | Almost all time, no effort |
| Timer | You start and stop a timer on a task | Occasionally, for precise work |
| Added | You add work after the fact in Close the day | Unplanned work |

**Close the day** (optional evening prompt, under a minute)

- Today's blocks sit on one time scale: the plan as a dashed outline, what happened as a solid bar.
- Drag a block's end if it ran long or short.
- Mark a block that didn't happen; its task is offered a move to tomorrow.
- Add unplanned work ("1 h on Exo bug fixes after gym").
- The footer shows planned vs actual, per category, and what is still open.
- Closing marks the day as reviewed; an unclosed day still counts its planned blocks.

**Review** (Day, Week, Month)

- A written summary at the top: generated by the assistant, or from templates with AI off.
- Hours per category as a solid bar for actual with a mark for planned; each category expands into its projects. Group by category, project or tag.
- Hours by day, stacked by category.
- Habit history: streaks and a strip or month of dots.
- "Noticed" patterns from the assistant.
- An ask bar for questions about your own time.

# Assistant

The assistant is optional: it understands requests and decides which tools to call, while plain code does the real work, and nothing changes until you confirm.

**What it does**

- Finds time for a list of tasks and shows the suggestions as ghost entries on your day.
- Plans your Inbox into the week; reschedules missed tasks.
- Writes the Review summary and "Noticed" patterns.
- Answers questions about your own data.
- Holds a conversation in Assistant chat, with proposed changes shown as cards to confirm.
- Understands quick add lines the parser cannot.

| Tool | Does |
| --- | --- |
| get_schedule(range) | Events, tasks and blocks for a period |
| find_free_slots(range, duration, category) | Gaps that respect working hours, quiet days and meetings |
| propose_changes(changes) | Shows cards; applies only after the user confirms |
| get_totals(range, group_by) | Hours by category, project or tag; planned vs actual |
| get_habits(range) | Logs and streaks |
| search_tasks(query) | Finds tasks by text, project or tag |
| draft_message(context) | Drafts a note, for example asking to move someone else's meeting |

**Providers.** OpenRouter (default), any OpenAI-compatible endpoint, or a local model on the device (Ollama, LM Studio on desktop). Calls go through the server by default, which lets scheduled summaries run; "direct from device" is available for local models. Each person sets their own key.

**Models per job.** A small fast model for quick add, a stronger one for planning and chat, reviews like planning, plus a fallback list tried in order when a model is busy.

**Privacy level.** Totals only (default), task titles, or titles and notes.

**Quotas.** Hours shows free requests used today, caps retries, and calls the model only when needed.

| Feature | Without AI |
| --- | --- |
| Quick add | Rule parser handles all structured input |
| Voice | Works, through the same parser |
| Find time | "Find a slot" suggests the earliest free gaps |
| Today and Review sentences | Template-based |
| Review | Charts, totals and planned vs actual; no written insights |
| Overdue tasks | "Move all to tomorrow" or "Find slots" |
| Command bar | Search and commands only |

With AI off the interface switches to a basic mode: "or ask…" hints disappear and AI-only controls are hidden rather than greyed out.

# Tablets and ambient display

A tablet can be a dedicated, always-on Hours display, the same as desktop ambient mode.

- **Fullscreen:** no navigation or system bars (immersive mode), and the screen is kept awake while ambient mode is open.
- **Content:** the same as desktop ambient: the day sentence, the day line, what's next, habit dots and quiet reminder lines.
- **Touch:** tap a habit to +1, tap a task to complete it, tap the add bar to capture by text or voice; swipe up or tap a corner to exit to the full app.
- **Start when charging (optional):** uses Android's screen saver (DreamService), so a docked tablet shows Hours automatically.
- **Start on launch (optional):** for a tablet that is only ever used as an Hours display.

**Built for being on all day**

- **Night dimming:** lowers brightness and switches to the Ink or Study theme on a schedule or at sunset; optionally turns the display almost off during quiet hours, showing only the time and the next item.
- **Burn-in protection:** the whole layout drifts by a few pixels every few minutes, and nothing bright stays in one place.
- **Reminders:** a quiet line with an action button and a soft chime, never a pop-up or alarm sound unless the user chooses otherwise.
- **Offline:** works from the local database and resyncs when the connection returns.

**Settings › Ambient display** (tablets and desktop): start on charge, start on launch, night dimming schedule, theme by time of day, and which elements to show.

**Widgets** get larger tablet sizes: a wider Agenda and a combined Today widget.

# Screens and navigation

Main navigation is Today, Week, Inbox, Projects, Habits and Review, with Settings and the assistant one step away. Every screen is in `designs/` in this package and on the design canvas: local design package

| Screen | Purpose | Designs (file in designs/) |
| --- | --- | --- |
| Today | The day as a sentence, the day line, the agenda, habits and the add bar | Main, DesktopDark, DesktopStudy, PhoneToday |
| Ambient mode | Fullscreen Today for a second monitor | Ambient |
| Tablet ambient mode (landscape and portrait) | Always-on tablet display with touch, night dimming and burn-in drift | To design |
| Week | Seven-column planner spread with a "this week" tray | Week, PhoneWeek |
| Inbox and Someday | Undated tasks with one-tap decisions and "Plan these" | Inbox |
| Projects | Projects grouped by category | Projects |
| Category detail | A category's projects, loose tasks, meetings, time and settings, including all linked calendars with the default marked | CategoryDetail |
| Project detail | Tasks by when, linked meetings, hours, notes | ProjectDetail |
| Task detail | Every field of a task, sync toggle, steps, timer | TaskDetail, PhoneTaskSheet |
| Habit detail | Today's count, month of dots, streak, reminders | PhoneHabit |
| Review | Hours, planned vs actual, habits, patterns | Review, PhoneReview |
| Close the day | Evening correction of blocks | CloseDay |
| Command bar | Add, ask, search, run commands | CommandBar |
| Quick add sheet | Capture with chips and voice | QuickAdd |
| Find time proposal | Suggested slots as ghost entries | PhoneAssistant |
| Assistant chat | Conversation with confirmable cards | Chat, PhoneChat |
| Widgets | Agenda with +, Next up, Habits, Add bar; tablet sizes: wider Agenda, combined Today | Widgets (tablet sizes to design) |
| Settings › Calendars | Sync mode per calendar | SettingsCalendars |
| Settings › New tasks | Defaults and entry-point rules | SettingsDefaults |
| Settings › Assistant | Provider, key, models, privacy, usage | Settings |
| Settings › Data | Export, import, backups; optional TickTick import link | SettingsData |
| Settings › Ambient display | Start on charge, start on launch, night dimming, theme by time of day, elements shown | To design |
| Sign in | Sign in and first-sign-in password change | SignIn |
| Onboarding | Connect Google (with sync mode and category per calendar), categories, assistant | Onboarding |

**Reaching Category detail.** It is not in the main navigation. It opens from:

- the Projects page, by clicking a category heading (the primary route);
- a category chip or dot anywhere, for example "Exo app · Work" in Task detail or Project detail;
- Review, by clicking a category name in "Where the hours went";
- the Today and Week filter pills: a click filters, a right-click or long-press opens the category;
- the command bar, by typing the category name, for example "go to Work";
- Settings › Categories, where each row opens its detail page.

Android Inbox, Projects, Category and Project detail, Settings and Close the day reuse the compact Today, Week and Review layouts. Settings sections not drawn (Account, Categories, Notifications, Appearance, Server) follow the same settings layout.

# Design system

Three themes share one layout and one set of components; only colour and, in Study, the serif change.

| Token | Paper | Ink | Study |
| --- | --- | --- | --- |
| Ground | #F3F0E8 | #12110F | #16110D |
| Surface | #FBFAF6 | #1B1A17 | #1F1813 |
| Text | #17160F | #EEEAE0 | #ECE3D2 |
| Quiet text | #66625A | #9B968A | #A6977F |
| Rule | #DEDAD0 | #2B2A26 | #2C241D |
| Border | #D6D1C4 | #3A3833 | #3D3228 |
| Work | #B04A22 clay | #F07A4A | #C2646F maroon |
| Personal | #2D5F7A slate | #7FB3D1 | #C8A35E brass |

Widgets in Paper use a parchment variant (ground #EFE7D8, Work #7E2733, Personal #7A5E22). Themes can switch automatically by time of day. Category colours are editable; each pair differs in lightness, not just hue.

| Use | Font | Size and weight |
| --- | --- | --- |
| Day sentence (desktop) | Inter Tight; Newsreader in Study | 64–96 px, light |
| Page headline | Inter Tight; Newsreader in Study | 48–56 px, light |
| Next task in agenda | Inter Tight; Newsreader italic in Study | 28–31 px |
| Agenda rows | Inter Tight; Newsreader in Study | 22–24 px |
| Body and controls | Inter Tight | 14–17 px |
| Labels | Inter Tight, uppercase, tracked | 12–13 px |

Fonts are bundled with the app so it works offline.

**Components**

- Day line: one thin rule across waking hours, coloured segments for timed items, a dot for now, the past faded.
- Agenda row: time in the margin, name in large type, a thin rule between rows.
- Soft circle: outline when open, filled and quiet when done; habit dots in rows.
- Pills: filters, chips (solid when typed, dashed when defaulted), segmented controls.
- Proposal card: dashed border in the category colour, with Add and Change buttons.
- One round dark button for the main action.
- Study details: double rules, Roman numerals on the day line, gentler wording.

**Rules.** No gradient washes, no emoji, no red alarms. Text contrast at least 4.5:1 (3:1 only for large quiet text). Touch targets at least 44 px.

**The mark.** An H built from the app: two stems are the edges of the day, the crossbar is the day line, and a dot just past the middle is now. Files are in `logo/`: the mark, wordmark lockups, app icons in all three themes, round Android masks, favicons drawn heavier for small sizes, and a one-colour notification glyph.

# Architecture

One TypeScript codebase for every client, wrapped in thin native shells, syncing with a small self-hosted Bun server; the whole system is one language, so types, sync logic and the quick-add parser are shared.

```
Clients (React + TypeScript, local SQLite)
  Desktop · Tauri        Web · PWA        Android · Capacitor + Kotlin
            \               |                 /
             \—— sync, sign-in, assistant · HTTPS ——/
                            |
Hours server · Docker Compose on your VPS
  Caddy (HTTPS) → Bun + Hono API and CLI → Postgres
                    |                 |
          Google Calendar API   OpenRouter or local model
```

Clients never talk to Google directly; the server owns calendar sync and, by default, AI calls. A desktop can optionally call a local model directly.

| Client concern | Choice |
| --- | --- |
| Interface | React + TypeScript, shared by all platforms |
| macOS, Windows | Tauri: low memory for all-day use, tray, global shortcut, native notifications, OS keychain, launch at startup |
| Android | Capacitor wrapping the same app |
| Android native (Kotlin) | Widgets (Jetpack Glance), exact-alarm reminders, on-device speech recognizer, Android Keystore, immersive mode and keep-awake for ambient, screen saver (DreamService) |
| Web | Same app as an installable PWA, served by the Hours server |
| Local database | SQLite on every device (native plugins; WebAssembly in the browser) |
| Quick add parser | chrono date parsing plus Hours' own grammar |
| Recurrence | RRULE |
| Fonts | Inter Tight and Newsreader, bundled |

| Server concern | Choice |
| --- | --- |
| Runtime and API | Bun + Hono |
| Database | Postgres; every row owned by one user; row-level security as a second safety net |
| Accounts | argon2id passwords, one session per device, CLI for create, reset, list and remove |
| Google | Holds each user's Google sign-in; push notifications with polling fallback |
| Assistant | Proxies AI calls by default; runs scheduled summaries |
| Hosting | Docker Compose on the existing VPS: Bun, Postgres, Caddy for automatic HTTPS; serves the web app and API |

**Sync protocol.** Local-first: every device works offline against its own database. Each change is recorded with the record's ID, the changed fields and a hybrid logical clock value. Devices push their changes and pull everything newer than their last cursor; the server keeps the latest value per field and returns the merged result. Deletions are soft, so they sync like any other change.

| Endpoint | Purpose |
| --- | --- |
| POST /auth/sign-in, /auth/sign-out, /auth/password | Sessions and password change |
| GET /auth/sessions, DELETE /auth/sessions/:id | Signed-in devices |
| POST /sync/push, GET /sync/pull?cursor= | Change exchange |
| GET /google/connect, /google/callback | Connect a Google account |
| PATCH /calendars/:id | Sync mode and visibility |
| POST /assistant/chat, /assistant/plan | Assistant requests (tool calls run on the server) |
| GET /export?format=, POST /import | Data in and out |
| POST /google/webhook | Google change notifications |

# Import, export and backups

Everything a person has in Hours can be taken out and brought back; secrets never leave the server.

| Format | Direction | Contents |
| --- | --- | --- |
| Hours JSON | Export and import | Everything: categories, projects, tasks, subtasks, reminders, habits, habit logs, time entries, day closes, meeting links, settings. Versioned (`hours_export_version`) with a documented schema |
| CSV, time entries | Export | One row per block: start, end, source, task, project, category, tags |
| CSV, tasks | Export and import | One row per task with state, dates, project, category, tags |
| ICS | Export | Timed tasks, for any calendar app |
| TickTick backup (optional) | Import | Nice-to-have, not core v1. Lists become projects, tags carry over, dates and recurrence mapped |

**Import modes.** Merge with existing data, or Replace everything (a full restore). Imports show a summary of what will change before applying.

**Automatic backups.** A nightly Hours JSON export to a chosen folder, keeping the last 30. Never included: passwords, sessions, Google tokens and AI keys.

# Security and privacy

- **Passwords:** argon2id hashes; a starting password must be changed at first sign-in.
- **Sessions:** one per device, revocable by the person; a password reset revokes all of them.
- **Isolation:** every request and every sync is scoped to the signed-in user; Postgres row-level security enforces it a second time.
- **Secrets:** Google tokens and AI keys are encrypted on the server; on devices, anything secret lives in the OS secure store (macOS Keychain, Windows Credential Manager, Android Keystore).
- **Transport:** HTTPS only, through Caddy.
- **Disk:** the database volume encrypted at rest.
- **AI privacy:** the assistant sees totals only by default; free-model providers may keep prompts, which the settings screen says plainly.
- **Server owner access:** the owner can technically read everyone's data. Full end-to-end encryption is out of scope because it would stop server-side Google sync and the assistant. Friends should be told.

# Constraints and costs

Hours runs at no ongoing cost beyond the existing VPS, provided the free tiers below are set up correctly.

| Service | Cost | Constraint | How Hours handles it |
| --- | --- | --- | --- |
| Google Calendar API | Free | A consent screen left in "Testing" issues sign-in tokens that expire after 7 days | Set the Google Cloud app to "In production"; no verification needed |
| Google OAuth, unverified | Free | Up to 100 users; a warning screen at sign-in | Fine for the owner and friends |
| Google Workspace (work) | — | An organisation's admin may block third-party apps | Check the work account early |
| OpenRouter free models | Free | 20 requests a minute; 50 a day, or 1,000 a day after $10 of lifetime credit purchases | Rule parser first; AI only when needed; capped retries |
| OpenRouter limits per account | — | People sharing one key share one daily quota | Each person adds their own key |
| VPS | Existing | Needs a public HTTPS address for Google push notifications | Caddy on the VPS provides it |
| Email | None | Not used | Accounts and resets through the server CLI |

Sources: Google — https://developers.google.com/health/setup ; OpenRouter help — https://openrouter.zendesk.com/hc/en-us/articles/39501163636379

# Build plan

Eight core milestones, each usable on its own, plus one optional; no dates are set yet.

1. **Foundations.** Shared types and schema, the server on the VPS (Docker Compose, Bun, Postgres, Caddy), accounts and the CLI, sync push and pull, desktop and web shells.
2. **Today and capture.** Categories, projects, tasks and states, the Today page with sentence, day line and agenda, quick add with the rule parser, defaults and chips, the command bar, Paper and Ink themes.
3. **Google.** Google Cloud app in production, connecting accounts, per-calendar sync modes, events in, tasks out, meeting links, push notifications.
4. **Week, Inbox and projects.** Week spread and tray, Inbox and Someday, Projects, Category and Project detail, Task detail, recurrence, carry-over.
5. **Habits and reminders.** Counter and slot habits, all reminder types, actionable notifications, quiet hours, ambient mode on desktop.
6. **Android.** Capacitor app, native widgets, exact alarms, voice capture, Keystore; then tablet layouts and tablet ambient mode (immersive, keep-awake, screen saver, night dimming, burn-in drift, tablet widget sizes).
7. **Time and Review.** Time entries, timer, Close the day, Review screens, Study theme.
8. **Assistant and data.** Provider settings, tools, Find time, chat, written reviews; export, import and automatic backups.
9. **Optional: TickTick import.** Only after the assistant, and dropped if time is short. Reached from an "Import" link in Settings › Data, never a step in onboarding.

# Open questions

- [ ] Which theme is the default for new users: Paper, Ink or Study?
- [ ] Does the work Google account allow third-party apps?
- [ ] Should Close the day be prompted every evening, or only when blocks look off?
- [ ] When a synced task is completed, should its Google event be marked done or deleted by default?

# Hours

Hours is a self-hosted personal planner for the web, Windows, macOS, and Android. Today brings tasks, calendar events, and habits onto one page. At the end of the day, record what actually happened and see where your time went.

![Hours Today in the Paper theme, showing a day of studio work and a walk](docs/screenshots/today.png)

## A day in Hours

- **Capture** a task in one line. “At 4” schedules a block. “By 4” sets a deadline. Keep undated tasks in the Inbox or pick a project.
- **Plan** around meetings in Week. Connect Google Calendar if you want events alongside your tasks. Choose which calendars receive scheduled tasks.
- **Track** habit check-ins and time spent. Close the day to review unfinished tasks and compare planned and actual time by project or category.
- **Keep Today in view** on a second monitor or tablet with Ambient mode. Each device can choose Paper, Ink, or Study.
- **Connect another app** over MCP. Read schedules, free slots, totals, habits, and tasks. Give a connection permission to suggest changes and approve them in Hours. [MCP setup and examples](docs/MCP.md)

<details>
<summary>Week on desktop and Today on a phone</summary>

![Week in Ink, showing scheduled work across the week](docs/screenshots/week.png)

<img src="docs/screenshots/phone-today.png" width="340" alt="Today in the Study theme at phone width">

The screenshots use fictional records in the web app.

</details>

## Download the apps

Get the Windows installer, universal macOS disk image, or signed Android APK from the [latest GitHub release](https://github.com/Kushalrock/hours/releases/latest). Enter your own Hours server URL when you sign in.

## Install on your server

Download and extract the source, or clone this repository. On a Linux server with Docker Compose v2 and OpenSSL, point a domain to the server, allow inbound TCP ports 80 and 443, and run this from the Hours folder. Replace the hostname and email with yours.

```sh
sh deploy/setup.sh hours.example.com you@example.com
```

Open the URL it prints and sign in with the generated starting password. The script creates the database credentials and encryption key. Keep a private backup of `deploy/.env`. [Setup and troubleshooting](docs/SELF_HOSTING.md) · [Changelog](CHANGELOG.md)

## Run locally

Install Bun 1.3 and Docker with Compose. The web client and server run as separate processes. From the repository root:

```sh
bun install --frozen-lockfile
bun run db:up
bun apps/server/src/cli.ts user add reader@example.org
```

Wait for PostgreSQL to accept connections before creating the account. The command prints a starting password. Start the API in one terminal and the web client in another:

```sh
bun run dev:server
```

```sh
bun run dev:web
```

Open [localhost:5173](http://localhost:5173), sign in with the email and starting password, then choose your own password. The API listens on port 8787. The development database uses port 5432. Google Calendar and the AI assistant are optional.

## Self-hosting and documentation

| Goal | Guide |
| --- | --- |
| Run Hours on your domain, create accounts, and manage backups | [Self-hosting](docs/SELF_HOSTING.md) |
| Connect an application over Streamable HTTP | [MCP connector](docs/MCP.md) |
| Manage a deployment and build releases | [Operations](docs/OPERATIONS.md) |
| Build a native app | [Desktop](apps/desktop/README.md) · [Android](apps/android/README.md) |
| Understand the screens and interactions | [Design package](design/README.md) · [Project brief](design/brief/Hours-Detailed-Project-Brief.md) |

## How it fits together

`apps/web` contains the React interface shared by the browser, Tauri desktop shell, and Capacitor Android shell. The client stores changes in IndexedDB and syncs them with the Bun/Hono API in `apps/server`. PostgreSQL stores each user's records. `packages/shared` contains the scheduling, parsing, time accounting, and merge rules.

## Contributing and license

See [Contributing](CONTRIBUTING.md) for the development checks and pull request workflow, the [Code of Conduct](CODE_OF_CONDUCT.md) for community expectations, and the [security policy](SECURITY.md) for private reporting.

Hours is licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`). Third-party components retain their respective licenses.

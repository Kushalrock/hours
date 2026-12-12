# Self-host Hours with Docker Compose

The production Compose file runs PostgreSQL 17, the Hours API and web client, and Caddy. Use a host with Docker Compose, a domain pointing to the host, and inbound ports 80 and 443 for Caddy. Run these commands from the repository root.

## Quick start

Use Docker Compose v2 with support for `up --wait`, a POSIX shell, and OpenSSL. In your DNS provider, create an A record for your hostname pointing to the server’s public IPv4 address. If you publish an AAAA record, its IPv6 address must also reach the server. Allow inbound TCP ports 80 and 443.

From the extracted or cloned Hours folder, replace both example values and run:

```sh
sh deploy/setup.sh hours.example.com you@example.com
```

Open the HTTPS URL printed at the end. Sign in with the email and starting password from your terminal, then choose a new password. You can start adding tasks immediately. Running the command again with the same hostname preserves your credentials.

## Manual setup

Use this path to choose credentials and storage locations yourself.

1. Copy `deploy/.env.example` to `deploy/.env`. Set `HOURS_DOMAIN` to your hostname.
2. Generate separate random values for `POSTGRES_PASSWORD` and `HOURS_DB_PASSWORD`. Hexadecimal values work directly in the supplied initialization script and connection URL; `openssl rand -hex 32` generates one value. Set `SECRET_KEY` to the output of `openssl rand -base64 32`. Keep these values with your private deployment backups.
3. Set `BACKUP_HOST_DIR` to a persistent host directory writable by the server container. Supply Google OAuth credentials only if you want calendar sync. The callback URL is `https://YOUR-HOST/api/google/callback`.
4. Build and start the services, then create the first account:

```sh
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build
docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec server hours user add reader@example.org
```

Open your HTTPS domain and sign in with the starting password printed by the CLI. The user chooses a new password on first sign-in. The server applies database migrations during startup. Visit `/api/health` to check its database connection.

## Common first-run questions

- **Do I need Google or an AI key?** Both integrations are optional. You can set them up later.
- **Where is my data?** PostgreSQL uses a Docker volume. The default nightly export folder is `deploy/backups/`.
- **The page does not open.** Check DNS and inbound ports, then run `docker compose --env-file deploy/.env -f deploy/docker-compose.yml logs --tail=50 caddy server` from the repository root.
- **I lost my starting password.** Run `docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec server hours user reset-password you@example.com` with your email. This signs that account out of its devices.
- **How do I update?** Back up your database and configuration, read the [changelog](../CHANGELOG.md), then run the setup command from the updated source using the same directory and hostname.

## Data and recovery

The database volume holds account and sync data. The server also writes nightly per-user exports under the configured backup directory. To recover a full installation, retain PostgreSQL backups, your deployment configuration, the encryption key, and the backup directory. User exports omit account credentials and provider secrets. Keep any native app signing material separately if you distribute signed updates.

## Connecting clients

The web app is served at the domain root. Native apps use the server address entered at sign-in. MCP clients connect to `/mcp` with a token created in **Settings → Account → Connected apps (MCP)**. [MCP setup and sample requests](MCP.md) · [Operations and release builds](OPERATIONS.md)

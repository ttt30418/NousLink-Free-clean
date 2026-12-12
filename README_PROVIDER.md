# NousLink — Operator Guide

## Online registration and sign-in

NousLink uses Supabase Auth to register and verify users. Create a Supabase project, enable the Email provider, configure email confirmation according to your service policy, and add `http://127.0.0.1:8787/cabinet` and `http://localhost:8787/cabinet` to Redirect URLs. For a public HTTPS domain, add the exact URL `https://your-domain/cabinet` and set the Site URL to the domain root. Supabase returns an access token; the NousLink server verifies it through the Auth API and links the Supabase user ID to one API key. The Supabase password is never sent to the NousLink server.

Set `SUPABASE_URL` and the public `SUPABASE_ANON_KEY` (or a publishable key, if supported by your project) in `env.local.bat`. Never use a service-role/secret key. This value is sent publicly to the cabinet browser and is not a secret.

After restarting, open `/cabinet`, sign up, confirm your email if Supabase requests it, and sign in. If the email is already registered, the cabinet will offer sign-in or password recovery. **Forgot password?** sends a recovery email; follow its link to set a new password in the cabinet. Then create an API key. The user's key is shown only when issued. To replace it, select **Issue new key**; the previous key is revoked immediately, while the balance and quota are transferred.

If Supabase requires email confirmation, a message to check your inbox appears after registration. Sign in with the same email and password. Supabase handles passwords and recovery; NousLink does not store passwords.

## Balance and renewals

The first issued key receives 50 credits. At every UTC midnight, another 50 are added regardless of the remaining balance. Unused credits never expire, and there is no accumulation cap. The cabinet countdown shows the next UTC renewal and refreshes the balance automatically.

Each successfully completed chat completion consumes one request, regardless of response length. A request is reserved before execution. An upstream error, invalid request, queue timeout, or incomplete SSE stream releases the reservation. Concurrent requests are included in balance checks to prevent overspending.

Additional limits: 5 new registrations per IP address per hour and 120 API requests per IP address per minute. Upstream Nous limits are shared by all users and are not controlled by NousLink.

## API

- `GET /plans` — the only plan, `free`, with `requestsPerDay: 50`; `billingEnabled: false`.
- `POST /register` — issue one API key to a verified Supabase user; requires `Authorization: Bearer <Supabase access token>`.
- `GET /cabinet/data` — user profile, balance, next renewal time, and API key status; requires a Supabase access token.
- `POST /cabinet/key/rotate` — replace the user's API key; requires a Supabase access token.
- `GET /account` — API key information; requires `Authorization: Bearer <NousLink API key>`.
- `GET /v1/models` — the `nous/welcome` model; requires an API key.
- `POST /v1/chat/completions` — regular or SSE-streamed chat completion; requires an API key.
- `GET /health`, `GET /ready` — local gateway/session status. `/ready` does not verify actual inference upstream availability.
- `POST /checkout` and payment webhooks are disabled.

Example model request:

```bash
curl https://your-domain/v1/chat/completions \
  -H 'Authorization: Bearer YOUR_NOUSLINK_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{"model":"nous/welcome","messages":[{"role":"user","content":"Hello"}]}'
```

OpenAI-compatible client URL: `https://your-domain/v1`; model: `nous/welcome`. The API key is issued by NousLink. A Supabase access token is used only to sign in to the cabinet and manage the user's own key.

## Local startup

1. Windows 10/11 and Node.js 22.13 or later are required.
2. Copy `env.example.bat` to `env.local.bat` and fill in the Supabase URL and anon/publishable key.
3. Run `start_nouslink.bat`; open `http://127.0.0.1:8787/cabinet`.
4. If you need OpenCode, configure its CLI and run `start_project.bat`.

The regular local OpenCode configuration uses `local-gateway` over loopback. It is intended for personal local use and does not count toward an online account's quota. The fixed local key does not work in online/Tunnel mode.

## Public deployment

For a regular server, set `BOSS_ADMIN_TOKEN` to a value at least 32 characters long and run `start_nous_server_online.bat` only behind a TLS reverse proxy. Caddy example:

```caddyfile
api.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Block firewall access to port 8787 from the internet; expose only HTTPS externally.

For Cloudflare Tunnel, set the same `BOSS_ADMIN_TOKEN` and run `start_cloudflare_tunnel.bat`. The script uses `cloudflared` (if needed, it downloads the official Windows release and verifies its SHA-256 hash), starts the gateway with the local bypass disabled, and creates a local client configuration page. A quick Tunnel URL may change after a restart. Stop it with `stop_cloudflare_tunnel.bat`. The files `connect-key.json`, `connect-data.json`, and `connect-details.html` contain a private API key—keep them secret.

## Admin panel

Open `/admin` and enter `BOSS_ADMIN_TOKEN`. The panel shows statistics, the key directory, environment settings, logs, and audit history. It can issue, disable, and rotate keys; toggle public registration; edit the shared system prompt; and create a backup. The panel API is protected by the token, although the sign-in page itself can be opened without one. The token is stored in the tab's `sessionStorage`.

The current admin panel does not include Supabase user-management functions. Delete or block users in the Supabase Dashboard. To block API access as well, disable the linked key in NousLink.

## Settings and storage

`config.json` defines plans and limits. This build has only the `free` plan, 50 new requests per day, and `billing.enabled: false`. Keys, accounts, balances, reservations, and payment data are stored in separate SQLite records; the audit log is stored in a separate table with the latest 2,000 events retained. Legacy KV-format state is migrated automatically when a document is first read. API secrets are stored only as a salt plus a scrypt hash. The upstream Nous session and Tunnel credentials contain secrets.

Default data directory: `%LOCALAPPDATA%\NousLink\data`. Windows ACLs restrict access to the current user and SYSTEM. Configuration secrets are set in `env.local.bat`, which is copied to the protected directory on first launch. Do not commit `env.local.bat` or publish the data directory.

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase Auth project URL |
| `SUPABASE_ANON_KEY` | Public anon/publishable key; not a service-role key |
| `BOSS_ADMIN_TOKEN` | Owner token; required for online/Tunnel mode, at least 32 characters |
| `BOSS_HOST`, `BOSS_PORT` | Bind address and port; default `127.0.0.1:8787` |
| `NOUSBRIDGE_DATA_DIR` | Override the data directory (legacy variable name retained) |
| `BOSS_NODE`, `OPENCODE_CLI`, `CLOUDFLARED_EXE` | Paths to the corresponding executables |

## Backup, restore, and checks

Create a backup with `npm run backup`. Restore only after stopping the gateway: `npm run restore -- "C:\path\backup.sqlite"`. Before replacing the database, the script checks SQLite integrity and saves the current database.

Commands: `npm test` runs tests, `npm run check` checks JavaScript syntax, and `npm run release:check` verifies release contents. On graceful shutdown, the gateway also attempts to save an SQLite snapshot.

## Troubleshooting

- Auth is not configured: check `SUPABASE_URL` and `SUPABASE_ANON_KEY`, then restart the gateway.
- Signup sent an email: add `/cabinet` to the Supabase project's Redirect URLs, confirm your email, and sign in.
- `401` in the cabinet: the Supabase session expired or was revoked; sign in again.
- `429 quota_exceeded`: the balance is empty; check the countdown. The next renewal adds 50 to the remaining balance.
- `429 rate_limit_exceeded`: the IP limit was reached; follow `Retry-After`.
- `502 auth_provider_unavailable`: the Supabase Auth endpoint is unavailable or misconfigured; check the URL and network.
- `502 nous_auth` / `nous_challenge`: the Nous upstream requires a refreshed session or browser verification.
- `refusing public exposure`: online/Tunnel mode requires an admin token at least 32 characters long.
- `node:sqlite` not found: upgrade Node.js to version 22.13 or later.

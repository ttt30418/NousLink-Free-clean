# NousLink — Full Description and Guide

NousLink is a Node.js gateway to the Nous model nous/welcome, with hosted identity through Supabase Auth, a user cabinet, an OpenAI-compatible API, and SQLite storage. Supabase handles registration, sign-in, and user verification; NousLink stores the link between a user and an API key, along with the user’s request balance. Passwords are never sent to NousLink.

## 1. Features and limits

- Email/password registration and sign-in through Supabase Auth.
- A hint when an email is registered again; “Forgot password?” sends a recovery email whose link opens the new-password form.
- One linked API key per Supabase user ID. The secret is shown once when created or rotated; the database stores only a salt and scrypt hash.
- User cabinet at /cabinet: email, key status, available request count, progress and countdown to the next credit grant; key issuance/rotation and endpoint settings.
- OpenAI-compatible endpoints /v1/models and /v1/chat/completions, including SSE streaming.
- The only plan is free: 50 new requests per day. Unused credits carry over indefinitely with no upper limit; another 50 are added each UTC day.
- A successful chat completion consumes 1 credit after the full response. Errors, queue timeouts, interrupted responses, and SSE streams without [DONE] release the reservation. Concurrent requests are reserved transactionally.
- Payments and paid plans are disabled.
- Registration: up to 5 new accounts per IP per hour. API: 120 /v1/* requests per IP per minute.
- All accounts share one Nous profile and queue. The upstream quota is shared and not controlled by NousLink.
- Admin panel: manage keys and registration, owner prompt, logs, audit, and backups.
- SQLite stores quotas, keys, and account links; Nous and Tunnel tokens are stored in the private data directory.

When a key is issued before the next UTC midnight, the user gets the initial 50 credits. Each subsequent daily renewal adds another 50, while the remaining balance carries over.

### Local OpenCode behavior

The project’s OpenCode config uses a dummy local-gateway credential, accepted only for direct loopback connections in normal local mode. Such local requests are not linked to an online account and do not consume its balance (the IP limit and shared queue still apply). Use an nb_... key to check a user’s personal quota. Online/Tunnel mode disables this local bypass.

## 2. Requirements and startup

Requirements: Windows 10/11, Node.js 22.13+, and internet access. OpenCode CLI is required only to start OpenCode. There are no external npm dependencies.

### Configure Supabase Auth

1. Create a Supabase project and enable the Email provider under Authentication.
2. Configure email confirmation and SMTP according to your product policy. When confirmation is enabled, users must verify their email before signing in.
3. In Authentication URL Configuration, add Redirect URLs http://127.0.0.1:8787/cabinet and http://localhost:8787/cabinet. For deployment, add the exact URL https://your-domain/cabinet and set Site URL to the public site root, https://your-domain. NousLink explicitly passes the /cabinet callback during registration. In the connected project, Supabase Site URL is currently http://localhost:3000 and is used only as a fallback.
4. Copy env.example.bat to env.local.bat.
5. Set SUPABASE_URL and the public SUPABASE_ANON_KEY (anon/publishable key) in env.local.bat. Do not use a secret/service-role key. NousLink sends the public key to the browser and verifies access tokens by requesting Supabase Auth /auth/v1/user.

Signup and sign-in are handled directly by the Supabase Auth REST API. Before issuing a key and for every cabinet request, the NousLink server verifies the access token online again. If Supabase is unavailable, new cabinet operations fail, but already issued nb_... keys continue to work through the API until separately disabled.

### Local startup

1. Run start_nouslink.bat.
2. Open http://127.0.0.1:8787/cabinet (or open the home page and select “Cabinet”).
3. Create an account, verify the email if Supabase requests it, and sign in. For an already registered email, the cabinet offers sign-in or password recovery.
4. Select “Get key” and save the secret shown in the dialog. It will not be shown again in the cabinet; if lost, rotate the key.
5. Configure a client with base URL http://127.0.0.1:8787/v1, model nous/welcome, and a Bearer key.
6. For OpenCode, use `start_project.bat`; set `OPENCODE_CLI` if needed. Add `-NoOpenCode` to start only the gateway.

To fully restart NousLink services, run restart_nouslink.bat. It restarts the gateway and, if it was active, Cloudflare Tunnel. Data, keys, and quotas are preserved. It does not close an open OpenCode window.

On first use, Nous may request a browser verification. start_nouslink.bat starts a loopback-only gateway on port 8787. npm start also starts the server; configure its host and port with BOSS_HOST and BOSS_PORT.

### Public deployment through an HTTPS reverse proxy

Set BOSS_ADMIN_TOKEN to a random value of at least 32 characters in env.local.bat. Configure a TLS reverse proxy to loopback port 8787, allow only HTTPS from outside, and block direct external access to port 8787. Then run start_nous_server_online.bat.

    api.example.com {
        reverse_proxy 127.0.0.1:8787
    }

The public cabinet address and Supabase redirect URL must use the actual HTTPS hostname. Never expose keys over HTTP.

### Cloudflare Tunnel

Set a strong BOSS_ADMIN_TOKEN and run start_cloudflare_tunnel.bat. If cloudflared is missing, the script downloads the official Windows binary and verifies its SHA-256 hash. It uses a trycloudflare quick tunnel or a configured named tunnel. The script creates an API key and a local connection-settings file; that file contains the secret key. If using a persistent named tunnel, set the Supabase Redirect URL and Site URL to the actual HTTPS hostname. Stop the tunnel with stop_cloudflare_tunnel.bat.

## 3. Cabinet and keys

/cabinet requests the public Supabase URL and anon key from /auth/config. Registration/sign-in use /auth/v1/signup and /auth/v1/token; the password is not sent to the NousLink API. The Supabase access token remains in sessionStorage and is refreshed with the refresh token. The server verifies it through the Auth API instead of trusting only the browser session object.

“Forgot password?” sends a request to Supabase Auth /auth/v1/recover with the allowed /cabinet redirect URL. The response is always neutral: Supabase does not reveal whether the address exists. After opening the email link, the cabinet displays a new-password form and sends the password to Supabase Auth /auth/v1/user in the authorized recovery session. When an already confirmed email is registered again, Supabase may return an empty identities list; the cabinet then offers sign-in or password reset. If the provider hides this signal, the cabinet shows general guidance to check email or sign in/recover the password.

After online sign-in succeeds, “Get key” calls POST /register with the Supabase bearer token. NousLink creates a key and links user.id to the key ID. The complete API secret is returned once. A forgotten secret cannot be recovered in the cabinet. “Issue new key” calls POST /cabinet/key/rotate; the previous key is revoked, while the user link and accumulated balance move to the new key.

The cabinet refreshes the balance from the server and shows a timer to the next UTC midnight credit grant. After the timer expires, the page reloads the balance. The balance is calculated as: prior available balance minus successfully completed requests, plus all 50-credit grants due since the next renewal was created/accounted for. Unused credits do not expire. There is no upper limit.

## 4. API and routes

| Method/path | Authorization | Function |
|---|---|---|
| GET / or /landing | Public | Landing page |
| GET /cabinet | HTML is public | Cabinet; operations require a Supabase session |
| GET /auth/config | Public | Supabase URL and public anon key |
| POST /register | Supabase access token | Create a linked NousLink API key |
| GET /cabinet/data | Supabase access token | Profile, balance, and next credit time |
| POST /cabinet/key/rotate | Supabase access token | Reissue the user’s key |
| GET /plans | Public | The only free plan and billing status |
| GET /account | NousLink API key | Plan, usage, and balance |
| GET /v1/models | NousLink API key | Model nous/welcome |
| POST /v1/chat/completions | NousLink API key (or local-gateway loopback) | OpenAI-compatible completion/SSE |
| GET /health, /ready | Public | Process/local-token status |
| /admin | HTML is public; API requires admin token | Admin panel |
| /admin/* | BOSS_ADMIN_TOKEN | Management and audit |
| POST /checkout, payment webhooks | Payments disabled | 503 billing_unavailable |
| /connect, /connect-data | Direct local access only in local mode | Client setup data; disabled in public mode |

Example request:

    curl https://your-domain/v1/chat/completions \
      -H 'Authorization: Bearer YOUR_NOUSLINK_API_KEY' \
      -H 'Content-Type: application/json' \
      -d '{"model":"nous/welcome","messages":[{"role":"user","content":"Hello!"}]}'

An API key is different from a Supabase bearer token: the former is used in AI clients; the latter is used only in the cabinet/key issuance flow. Chat request bodies are limited to 1 MiB. The upstream timeout is configurable and defaults to 120 seconds. Upstream 429 responses are retried up to 3 times, with a cooldown of up to 45 seconds.

## 5. Admin panel

Open /admin and enter BOSS_ADMIN_TOKEN. The token is stored in the tab’s sessionStorage.

- Overview: key count, requests, active free plan, and online Auth status.
- Keys: search, filter, CSV export, create, enable/disable, and rotate.
- Registration: toggle public signup.
- Owner prompt: shared system prompt added to all user requests; maximum 20,000 characters.
- Logs: latest 200 lines.
- Audit: latest 200 actions.
- SQLite backup.

Supabase users are managed in the Supabase Dashboard. Blocking a Supabase user does not automatically disable an already issued API key; disable that key in NousLink Admin as well to stop inference.

Admin API: GET /admin/stats, /admin/keys, /admin/payments, /admin/logs, /admin/env, /admin/prompt, /admin/audit; POST /admin/key/create, /admin/key/update, /admin/key/rotate, /admin/registration, /admin/prompt, /admin/backup.

## 6. Limits and settings

The current config.json contains only plans.free (requestsPerDay: 50) and billing.enabled: false.

- registration.enabled: allow or block creation of new linked keys (Admin panel).
- registration.maxPerIpPerHour: 5 new registrations per IP per hour.
- registration.trustCloudflareIpHeader: honor CF-Connecting-IP only when BOSS_TRUST_CLOUDFLARE_IP=1 is also set. The Tunnel script sets this variable itself; when starting manually, set it only behind a Cloudflare proxy and block direct access to the port.
- security.requestsPerIpPerMinute: 120 requests to /v1/* per IP per minute.
- security.authChecksPerIpPerMinute and authFailuresPerIpPer15Min: protect API-key authentication from guessing.
- security.upstreamTimeoutMs: 120000 ms.
- security.allowedOrigins and allowedHosts: CORS allowlists, empty by default.

Provider settings are stored in env.local.bat:

| Variable | Value |
|---|---|
| SUPABASE_URL | Supabase project URL |
| SUPABASE_ANON_KEY | Public Supabase key; never a service-role key |
| BOSS_ADMIN_TOKEN | Owner token; required online/Tunnel, at least 32 characters |
| BOSS_HOST, BOSS_PORT | Bind host/port; usually set by the script |
| BOSS_NODE | Node.js path if it is not found in PATH |
| OPENCODE_CLI | OpenCode CLI path |
| CLOUDFLARED_EXE | Optional path to cloudflared.exe |
| NOUSBRIDGE_DATA_DIR | Override private data directory; legacy variable name is retained |

## 7. Data, security, and backups

By default, data is stored in %LOCALAPPDATA%/NousLink/data:

- SQLite nouslink.sqlite: API-key salts/hashes, accounts, Supabase user ID → key ID mapping, balances/reservations, registrations, and audit.
- nous-session.json: Nous upstream secrets.
- Tunnel connect-key.json, connect-data.json, connect-details.html: API key in plaintext.
- logs/gateway.log: JSON logs, rotation at about 5 MiB, up to 3 archives.
- backups/: SQLite snapshots and imported backup data.

The local env.local.bat is copied into the protected directory. Windows ACL grants access to the current user and SYSTEM. Do not publish .env, env.local.bat, session/key/Tunnel files, the log directory, or the database.

Create a backup with npm run backup. Restore while the server is stopped with npm run restore -- "C:\path\backup.sqlite". Integrity is checked and the current state is backed up before replacement. On graceful shutdown, the gateway also attempts to create a snapshot.

## 8. Troubleshooting

- Cabinet says Supabase is not configured: set the URL and anon key, then restart the process.
- Signup asks you to check email: confirm the address and check Supabase SMTP and Redirect URLs.
- Cabinet returns 401: the session expired or was revoked; sign in again.
- 502 auth_provider_unavailable: check gateway access to Supabase, the URL, and DNS.
- 429 quota_exceeded: the balance is empty. The timer shows the next grant; it adds 50 without removing the remaining balance.
- 429 rate_limit_exceeded: follow Retry-After and reduce requests from this IP.
- 401 invalid_api_key: use the NousLink API secret and check that it has not been revoked.
- 502 nous_challenge/nous_auth: complete or repeat the Nous browser verification.
- 502 nous_error or 429 nous_rate_limited: Nous upstream is temporarily unavailable or rate-limiting requests; see logs/gateway.log.
- 503 auth_not_configured: Supabase variables are missing, or the URL is not HTTPS in public mode.
- refusing public exposure: online/Tunnel startup did not receive a strong BOSS_ADMIN_TOKEN.
- node:sqlite not found: Node.js 22.13+ is required.

## 9. Verification

    npm run check
    npm test
    npm run release:check

The complete backend API works without external npm dependencies. Real registration/sign-in, email, Supabase redirects, and Nous upstream access require a reachable Supabase project and valid env.local.bat settings. Without a user-provided Supabase URL/key, online Auth will not be enabled.

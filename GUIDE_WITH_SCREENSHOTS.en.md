# NousLink Free — guide with screenshots

A visual walkthrough of startup and the main workflows. The screenshots were taken from a clean copy unpacked from the archive: data is created on first run, and the archive contains no secrets. Port **8899** was used to isolate the test; a normal launch uses **8787** — the interface is identical.

## 1. Requirements and unpacking

- Windows 10/11, Node.js **22.13+** (no npm dependencies).
- Unpack `NousLink-Free-clean.zip` into any folder.
- Run `start_project.bat` (gateway + OpenCode) or `start_nouslink.bat` (gateway only).

The folder `%LOCALAPPDATA%\NousLink\data` is created automatically: it holds keys, quotas, the Nous session and the admin token. On first run `BOSS_ADMIN_TOKEN` is generated automatically, printed to the console **once** and saved to `env.local.bat` inside that folder.

## 2. Main page

After launching, open `http://127.0.0.1:8787/`.

![NousLink main page](screenshots/01-landing.jpeg)

It describes the free plan (50 requests per day), shows a sample `/v1/chat/completions` request, section links and a button that leads to the cabinet.

## 3. Personal cabinet

![Cabinet: Supabase Auth sign-in](screenshots/02-cabinet.jpeg)

The cabinet uses Supabase Auth (email/password). In a clean build `SUPABASE_URL` and `SUPABASE_ANON_KEY` are not set, so the page shows a clear message and the sign-in buttons are disabled — this is normal for a local setup without registration.

To enable the cabinet:

1. Create a Supabase project, enable the Email provider and email confirmation in Supabase.
2. Add `http://127.0.0.1:8787/cabinet` and `http://localhost:8787/cabinet` to Redirect URLs.
3. Copy `env.example.bat` to `env.local.bat` in the project root and set `SUPABASE_URL` and the public `SUPABASE_ANON_KEY` (never a service-role key).
4. Restart the gateway. After signing in, click "Get key" — the key is shown once.

## 4. The `/connect` page

![Third-party application connection page](screenshots/03-connect.jpeg)

It is available only from the computer running the bridge. There are "Refresh" and "Check connection" buttons, plus Base URL, API key and the `nous/welcome` model. If the tunnel is not running, these values are empty — that is expected. After starting `start_cloudflare_tunnel.bat`, the public address and key appear.

Do not publish this HTML page: it contains the API key.

## 5. Admin panel

Open `http://127.0.0.1:8787/admin` and enter `BOSS_ADMIN_TOKEN` (see the console on first run or `%LOCALAPPDATA%\NousLink\data\env.local.bat`).

![Admin panel sign-in](screenshots/04-admin-login.jpeg)

### Overview

![Overview: statistics and integration status](screenshots/05-admin-overview.jpeg)

Here you can see the number of keys, paid accounts, requests today and payments, the plans, and whether integrations are configured (secrets are never shown).

### Creating a key

![New API key dialog](screenshots/06-admin-created-key.jpeg)

Click "+ Create key", enter a name and click "Create". The key is shown once: copy it immediately.

![API keys table](screenshots/07-admin-keys.jpeg)

The table supports search, status filtering, enabling/disabling a key and changing its plan.

### System prompt

![Saving the system prompt](screenshots/08-admin-prompt.jpeg)

The owner prompt is injected into every request as a system message and applies immediately, without a restart.

### Environment and backup

![Environment variables and backup creation](screenshots/09-admin-settings.jpeg)

This section shows whether Supabase, payment providers and the admin token are configured, lets you enable/disable registration and create a verified SQLite backup.

## 6. Nous browser challenge

On the first request, free Nous guest access may require a one-time browser check. The gateway **opens the exact challenge URL in your browser automatically**; the same code is not reopened more than once per minute.

![502 response with challengeUrl](screenshots/10-challenge-response.jpeg)

If you call the API directly, the response contains `type: nous_auth` and a `challengeUrl` field.

![Verification page: VERIFIED](screenshots/11-challenge-verified.jpeg)

Open that URL in a browser and wait about 10 seconds until **VERIFIED / You're all set** appears. Nothing needs to be clicked.

![Successful chat response after verification](screenshots/12-chat-success.jpeg)

Then repeat the request — it returns `HTTP 200`. Check the state at `http://127.0.0.1:8787/health`: it should show `status: ready`, `challengeRequired: false`.

## 7. Diagnostics

| Address | What it shows |
| --- | --- |
| `/health` | session state, challenge flag, host and port |
| `/ready` | readiness for requests (200/503) |
| `/v1/models` | model list (API key required) |
| `/admin/logs` | recent log lines (admin token required) |

Log file: `%LOCALAPPDATA%\NousLink\data\logs\gateway.log`.

Checks from the project folder (`npm.ps1` may be blocked by PowerShell policy — call Node directly):

```bat
node --test tests
node tools\backup.js
node tools\verify_release.js
```

## 8. What not to move between computers

The folder `%LOCALAPPDATA%\NousLink\data` contains API keys, balances, the Nous session and the admin token. The archive contains none of it: a new device starts with clean state. Copy that folder only together with the Windows account, and only if you really need to migrate state.

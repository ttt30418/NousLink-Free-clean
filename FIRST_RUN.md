# NousLink Free — First Run on a New Computer

The archive contains source files only. It does not include this computer's keys, balances, sessions, or tokens. A clean state is created on the first run on a new machine.

## 1. Requirements

- Windows 10/11.
- Node.js **22.13 or later** (`node --version`). No npm dependencies are required.
- OpenCode CLI is needed only for the TUI or automated requests. It is not required to run the gateway by itself.

## 2. Start without registration (recommended path)

1. Extract the archive to any folder, for example `C:\Tools\NousLink`.
2. Run `start_project.bat`. It prepares the data directory, starts the gateway on `127.0.0.1:8787`, and opens the status page.
3. The `nousportal/nous/welcome` model is available in OpenCode (base URL `http://127.0.0.1:8787/v1`, key `local-gateway`). The local key does not consume an online account's quota.

To run only the gateway without OpenCode, run `start_nouslink.bat`.

On first launch, `BOSS_ADMIN_TOKEN` is generated automatically, printed to the console **once**, and saved to `%LOCALAPPDATA%\NousLink\data\env.local.bat`. Save it if you plan to sign in to `/admin`.

## 3. If you see “browser challenge required”

This is a one-time Nous/Cloudflare verification shared by all users of the gateway. **The gateway opens the exact verification link in your browser automatically**—both at startup and whenever a challenge is detected. You do not need to wait for the first request. The same link is not reopened more than once per minute. If the browser does not open (for example, if `BOSS_NO_BROWSER=1` or `-NoBrowser` was used):

1. Open `http://127.0.0.1:8787/health` and get the current status, or read `challengeUrl` from `%LOCALAPPDATA%\NousLink\data\nous-session.json`.
2. Open that URL in a browser and wait about 10 seconds for **VERIFIED / You're all set**. No button needs to be clicked.
3. Check `/health`; it should show `status: ready` and `challengeRequired: false`. The token will refresh on the next request.

## 4. Optional: online registration and user cabinet

1. Create a Supabase project, enable the Email provider, and **enable email confirmation in Supabase settings** (Confirm email).
2. Add `http://127.0.0.1:8787/cabinet` and `http://localhost:8787/cabinet` to Redirect URLs. For a public deployment, add the exact HTTPS cabinet URL.
3. Copy `env.example.bat` to `env.local.bat` in the project root and set:
   - `SUPABASE_URL` — the project URL;
   - `SUPABASE_ANON_KEY` — the public anon/publishable key. **Never use a service-role key.**
4. Restart the gateway, open `/cabinet`, sign up, and create an API key (it is shown only once).

Important: do **not** set `emailVerification: true` in `config.json`. This feature is not implemented in this build and would block registration with `verification_unavailable`. Configure email confirmation in Supabase instead.

## 5. What not to move between computers

`%LOCALAPPDATA%\NousLink\data` contains API keys, balances, the Nous session, and the admin token. Copy it only along with the Windows account and only when you need to migrate state. Do not publish the archive or backups directly online.

## 6. Useful commands

PowerShell's execution policy may block `npm.ps1`. Call Node.js directly instead:

```bat
node --test tests
node tools\backup.js
node tools\verify_release.js
```

## 7. Changes in this build

- Improved URL parsing: invalid `Host` or percent-encoding returns `400 invalid_url` instead of an internal `500` error.
- Added this first-run guide and updated the release manifest.
- The release state is clean; secrets from the previous computer are excluded.

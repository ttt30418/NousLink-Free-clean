# NousLink Free

<p align="center">
  <img src="landing/logo-mark.svg" alt="NousLink logo" width="96" />
</p>

NousLink is an OpenAI-compatible gateway for the `nous/welcome` model. It provides Supabase Auth registration, password recovery, and a user cabinet with an API key, request balance, and renewal countdown.

For setup on a new computer, see [First Run](FIRST_RUN.md).

## Free request balance

New accounts receive 50 requests. Another 50 are added every day at 00:00 UTC. Unused requests roll over indefinitely, with no balance cap. A successful response consumes one request; failed or incomplete responses release the reservation.

Registration is limited to five new accounts per IP address per hour. The API is limited to 120 requests per IP address per minute. All users share the same upstream Nous profile and queue.

## Quick start

1. Install Node.js 22.13 or later.
2. Create a Supabase project, enable Email/Password Auth, and add `http://127.0.0.1:8787/cabinet` and `http://localhost:8787/cabinet` to the Redirect URLs. For a public deployment, add the exact HTTPS cabinet URL.
3. Copy `env.example.bat` to `env.local.bat` and set `SUPABASE_URL` and the public `SUPABASE_ANON_KEY`. Do not use a service-role key. You may leave `BOSS_ADMIN_TOKEN` empty: the first launch generates a strong token, saves it to the protected `env.local.bat`, and prints it once.
4. Run `start_nouslink.bat`, then open `http://127.0.0.1:8787/cabinet`.
5. Sign up or sign in, select **Get key**, and save the key. It is shown only once when issued.

To start the gateway, OpenCode, and the `nous/welcome` model together, run `start_project.bat`. Options include `-NoOpenCode` (gateway only), `-NoBrowser`, `-NoPause`, and `-Dir "path"` (OpenCode working directory). Other arguments are passed to `opencode run` together with the model.

To restart the gateway and a previously active Cloudflare Tunnel, run `restart_nouslink.bat`. Keys, balances, and user data are preserved; an open OpenCode window is not closed.

## Documentation

- [Full description and guide](DESCRIPTION_AND_GUIDE.en.md)
- [Guide with screenshots](GUIDE_WITH_SCREENSHOTS.en.md)
- [Operator guide](README_PROVIDER.md)
- [First Run](FIRST_RUN.md)
- [Simplified Chinese guide](DESCRIPTION_AND_GUIDE.zh-CN.md)
- [Korean guide](DESCRIPTION_AND_GUIDE.ko.md)

## Security note

Public deployment requires an HTTPS reverse proxy or Cloudflare Tunnel, a strong `BOSS_ADMIN_TOKEN`, and blocking direct external access to port 8787. Data and backups are stored separately under `%LOCALAPPDATA%\NousLink\data`.

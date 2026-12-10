# Aria: a personal AI agent

A Muse-style assistant that gets things done, not just answers:

- **Chat** with an agent that uses tools (MiniMax function calling)
- **Memory**: saves lasting facts about you; view or delete them in the Memory tab
- **Upcoming**: to-dos and timed reminders. Reminders fire on the server, so they arrive even when the app is closed (in the "From Aria" chat)
- **Money**: log spending in plain words ("£12 lunch") and see 30-day totals by category
- **Approvals**: emails, messages, purchases and bookings are drafted as cards. Nothing goes out until you tap Approve, and you can edit the draft first

No dependencies. Run it with `node server.js`.

## Environment

| Variable | Default | |
|---|---|---|
| `MINIMAX_API_KEY` | (required) | MiniMax API key |
| `MINIMAX_MODEL` | `MiniMax-M3` | e.g. `MiniMax-M3.1-Flash` |
| `MINIMAX_BASE_URL` | `https://api.minimax.io/v1` | OpenAI-compatible endpoint |
| `DATA_DIR` | `./data` | where `db.json` is stored. Use a persistent disk |
| `PORT` | `3000` | |

## Roadmap
Gmail and Calendar connectors (send approved emails for real), web search, voice, a WhatsApp channel, and a daily morning brief.

## Web, browser and Gmail

Aria can search the web (`web_search`), read pages (`open_webpage`) and drive her own headless Chrome
(`browser_open`, `browser_click`, `browser_type`, `browser_scroll`, `browser_back`) with no setup —
the Docker image installs Chromium and she talks to it over the DevTools protocol. Each browser step
shows the user a screenshot. The browser runs on the server, so it is not signed in to the user's accounts.

Gmail (read inbox, send emails the user approves) needs a Google OAuth client:

1. Google Cloud Console → create a project → APIs & Services → enable **Gmail API**.
2. OAuth consent screen: External, add yourself under **Test users**.
3. Credentials → Create OAuth client ID → **Web application**.
   Authorised redirect URI: `https://aria.shipvolta.com/api/google/callback`
4. Set on the server: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_URL=https://aria.shipvolta.com`, then redeploy.
5. In Aria: Settings → Connect Gmail.

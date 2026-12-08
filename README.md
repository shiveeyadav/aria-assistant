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

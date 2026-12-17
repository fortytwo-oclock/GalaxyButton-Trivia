# 🪐 Galaxy Button

*Ask anything in the galaxy. Share the button press.*

An open-source **Kahoot-style Trivia** + **Jackbox-style Party Game** platform built with **Node.js 22+, WebSockets, SQLite (`node:sqlite`), React 19, HeroUI v3, and Tailwind CSS v4** — self-hostable anywhere with zero vendor lock-in.

**Live instance:** [galaxybutton.com](https://galaxybutton.com) • **[☕ Support Galaxy Button](https://buy.stripe.com/14AfZi9H45Sq67R6JXenS03)**

---

## Features

- **🧠 Live Trivia (Kahoot-style):**
  - 5 question types: **4-Choice**, **True / False**, **Multi-Select** (partial credit), **Type Answer**, and **Live Polls**
  - **Team Mode** (2–4 cosmic squads), Shuffle Questions/Answers, Classic Big-Screen Mode, Safe-Names-Only mode
  - Speed-weighted scoring, 2× Double Points, streak bonuses, answer distribution charts, and confetti podium
  - Visual Quiz Editor with **image upload / URL**, **JSON & CSV import/export**, and **1-click AI Fact-Check**
- **🎉 Party Modes (Jackbox-style, 2+ Players):**
  - **🎭 Quip Wars** *(Quiplash-style)* — Head-to-head funny prompts, anonymous voting, and Galaxy Sweep bonuses
  - **🤥 Fake Fact** *(Fibbage-style)* — Invent lies for weird-but-true facts and score for fooling friends
  - **🎨 Sketch Signal** *(Drawful-style)* — Touch/mouse phone drawing canvas, fake titles, and voting
  - Optional **AI Custom Theme Packs** for any party mode
- **✨ AI Quiz Studio & Fact-Checker:**
  - Supports **Gemini API** (`gemini-4-hydrogen` via `@google/genai`), self-hosted **Ollama** (`qwen3:*` with `think: false`), or **OpenAI-compatible** endpoints — plus an offline fallback if no AI key is configured
- **🎨 Modern UI:** HeroUI v3 + Tailwind CSS v4, **Light & Dark Mode**, mobile-first phone controllers, live floating emoji reactions, built-in Web Audio synth music/SFX, and QR-code room join.

---

## Self-Hosting Guide

Players join by scanning the QR code or visiting the host URL on their phones — so whichever option you choose below, make sure players can reach the server URL (either on the same Wi-Fi LAN or via a public domain/tunnel).

### Option 1: Docker Compose (Recommended — 1 Command)

```bash
git clone https://github.com/fortytwo-oclock/GalaxyButton-Trivia.git
cd GalaxyButton-Trivia
cp .env.example .env
# Optional: add GEMINI_API_KEY or OLLAMA_BASE_URL to .env
docker compose up -d --build
```

The app binds to `127.0.0.1:3000` on the host. Put **Caddy**, **Nginx**, **Traefik**, or a **Cloudflare Tunnel** in front of `localhost:3000` for public HTTPS (required for WebSockets over `wss://` on public domains), and set `TRUST_PROXY=private` (or `cloudflare`) in `.env` so per-IP rate limits see real visitor IPs.

### Option 2: Ubuntu / Linux VPS + Caddy (Auto-HTTPS)

Requires **Node.js 22+** and **Caddy**:

```bash
npm ci
npm run build
cp .env.example .env
# Edit .env (set PORT=3000, HOST=127.0.0.1, DB_PATH=/var/lib/galaxybutton/galaxybutton.db)
npm start
```

Example `/etc/caddy/Caddyfile` (handles HTTPS + WebSocket upgrades automatically):

```caddy
trivia.yourdomain.com {
    encode gzip zstd
    reverse_proxy 127.0.0.1:3000
}
```

### Option 3: Local Game Night on Home Wi-Fi (No Domain Needed!)

Run on any laptop, Mac, Windows PC, or Raspberry Pi so everyone on the same Wi-Fi can scan the QR code and play:

```bash
npm install
npm run build
HOST=0.0.0.0 PORT=3000 npm start
```

Find your computer's LAN IP (e.g., `192.168.1.50`), open `http://192.168.1.50:3000` on your TV/laptop, and host a game. The lobby QR code automatically points to `http://192.168.1.50:3000/join/<PIN>` so friends on the same Wi-Fi can scan and jump right in!

*(Want friends outside your house to join a local box? Run `cloudflared tunnel --url http://localhost:3000` or `tailscale funnel 3000` for an instant public HTTPS link!)*

### Option 4: Cloudflare (Containers / Tunnel)

- **Zero-config tunnel from any box:** `cloudflared tunnel --url http://localhost:3000` exposes your local or Docker instance over Cloudflare HTTPS with WebSockets out of the box.
- **Cloudflare Containers:** Deploy the included `Dockerfile` directly to Cloudflare Containers (or use a Cloudflare Worker + Durable Objects branch for pure serverless Workers).

---

## Configuration (`.env`)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP + WebSocket port |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` for Docker or LAN Wi-Fi) |
| `TRUST_PROXY` | *(blank)* | Visitor IP used for rate limits. Blank trusts `X-Forwarded-For` only from loopback (`127.x`, `::1`); `private` also trusts RFC1918/ULA peers (Docker/LAN proxy); `cloudflare` uses `CF-Connecting-IP` (only if Cloudflare is the sole ingress); `none` ignores all headers; or provide a comma-separated list of proxy IPs |
| `DB_PATH` | `./data/galaxybutton.db` | SQLite database file path |
| `GEMINI_API_KEY` | *(optional)* | Free/paid Gemini API key for AI generation & Fact-Check |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | Gemini model ID |
| `GEMINI_USE_SEARCH` | `false` | Set `true` to enable Google Search grounding on Gemini requests |
| `OLLAMA_BASE_URL` | *(optional)* | Self-hosted Ollama URL (fallback or primary) |
| `OLLAMA_API_KEY` | *(optional)* | Bearer token if your Ollama proxy requires auth |
| `OLLAMA_MODEL` | `qwen3:14b` | Ollama model name |
| `AI_DAILY_LIMIT` | `200` | Global daily cap across all AI-backed endpoints |
| `TURNSTILE_SECRET_KEY` | *(optional)* | Cloudflare Turnstile secret for AI rate protection |
| `REQUIRE_TURNSTILE` | `false` | Set `true` to reject AI requests when `TURNSTILE_SECRET_KEY` is unset |
| `WS_MAX_PER_IP` | `50` | Maximum concurrent WebSocket connections per client IP |
| `MAX_PLAYERS_PER_ROOM` | `100` | Maximum players per trivia room |
| `MAX_PARTY_PLAYERS` | `24` | Maximum players per party room |
| `ADMIN_ONLY_DELETE` | `true` | When `true`, only the Platform Admin can delete saved quizzes |
| `ADMIN_USERNAME` | `admin` | Initial admin username (applied only on first startup) |
| `ADMIN_PASSWORD` | *(generated)* | Initial admin password (applied only on first startup; if unset, a random one-time password is generated and logged, and must be changed on first login at `/admin`) |
| `CAST_APP_ID` | *(optional)* | Google Cast Custom Receiver Application ID |

## Platform Admin & Usage Stats

Visit `/admin` to sign in as Platform Admin, view weekly & recurring usage analytics, and moderate/delete saved trivia games.
- **First-time login:** Set `ADMIN_PASSWORD` in `.env` before first launch, or leave it blank to generate a random one-time password printed to the server log on startup (you will be forced to set a new 8+ character password before accessing admin controls). Changing credentials automatically revokes all other active admin sessions.
- **Delete protection:** Enabled by default (`ADMIN_ONLY_DELETE=true`) so guests can create and host quizzes freely without being able to delete saved games. Set `ADMIN_ONLY_DELETE=false` in `.env` if you want creators to delete their own quizzes.
- **JSON stats endpoint:** `GET /api/stats` returns anonymous weekly active users, recurring hosts (2+ distinct days in 30 days), rooms hosted by mode, and total players joined (hashed IPs only, no cookies or personal data).

## Support the Project

Galaxy Button is 100% free and MIT open-source. If it made your game night, classroom, or party more fun, you can help keep the servers spinning:

👉 **[☕ Support Galaxy Button via Stripe](https://buy.stripe.com/14AfZi9H45Sq67R6JXenS03)**

## License

MIT — see [LICENSE](./LICENSE).

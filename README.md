# AI Corporate Boardroom

A private, single-Chairman corporate governance and AI-assisted executive deliberation workspace built with React, TypeScript, Express, SQLite, and the server-side Gemini API.

This is a **text-only MVP** designed for one human Chairman and ten distinct AI corporate executives, built for self-hosting on a Debian VPS with Docker Compose and persistent SQLite storage.

---

## Core Capabilities

- **Single-Chairman Authentication**: Server-side credential verification using environment variables (`CHAIRMAN_USERNAME`, `CHAIRMAN_PASSWORD` or `CHAIRMAN_PASSWORD_HASH`) and HMAC-signed, `HttpOnly` session cookies.
- **10 Distinct AI Executives**: CEO, COO, CTO, CFO, CMO, CHRO, CSO, CPO, Company Secretary, and Independent Advisor — each with a defined name, communication style, domain responsibilities, and strict Chairman-approval constraints.
- **Structured Turn-Based Deliberation**:
  - CEO drafts a proposed meeting agenda using Gemini.
  - Invited executives respond in character to the meeting context and prior transcript turns, with explicit permission to disagree, propose counterproposals, and challenge unsupported assumptions.
  - Chairman can intervene at any moment with questions or directives and receive a contextual reply.
  - Pause, resume, or end sessions at any time.
- **Closing Synthesis & Governance Ledger**:
  - CEO produces a structured closing summary (proposals, disagreements, risks, requested Chairman approvals).
  - Company Secretary drafts formal meeting minutes and internal action items.
  - Chairman approves or rejects proposals (recording status only — **no automated financial transactions, external emails, purchases, or destructive actions are ever executed**).
- **Per-Meeting Cost & Usage Guardrails**: Configurable maximum Gemini model calls and response word lengths per meeting. Model calls stop automatically once the meeting cap is reached.

---

## AI Studio Preview vs. Persistent Self-Hosting

### Running in AI Studio Preview

1. Set `GEMINI_API_KEY` in **AI Studio Settings > Secrets**.
2. Optionally set `CHAIRMAN_USERNAME`, `CHAIRMAN_PASSWORD`, and `SESSION_SECRET` in Secrets.
   - If no environment credentials are set during preview, the sign-in screen presents a one-time **First-Run Chairman Setup** form that hashes your chosen password with `scrypt` and stores it in SQLite. Once claimed (or once environment variables are set), the setup form locks automatically.
3. **Important Preview Storage Notice**: In the AI Studio preview environment, container filesystem storage is **ephemeral**. SQLite records in `./data/boardroom.db` are **not guaranteed to survive a runtime restart or workspace reset**. Use a self-hosted Debian VPS with Docker Compose for durable production data.

---

## Environment Variables

Copy `.env.example` to `.env` before self-hosting:

```bash
cp .env.example .env
```

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for AI) | — | Server-side Gemini API key (never exposed to browser). |
| `GEMINI_MODEL` | No | `gemini-4-hydrogen` | Gemini model alias used for boardroom turns & minutes. |
| `PORT` | No | `3000` | HTTP server listening port. |
| `SQLITE_DB_PATH` | No | `./data/boardroom.db` | Path to the SQLite database file. |
| `CHAIRMAN_USERNAME` | Yes (prod) | — | Single-Chairman login username. |
| `CHAIRMAN_PASSWORD` | Yes* (prod) | — | Plaintext Chairman password in `.env` (use `CHAIRMAN_PASSWORD_HASH` instead if preferred). |
| `CHAIRMAN_PASSWORD_HASH` | Yes* (prod) | — | Optional `scrypt$<saltHex>$<hashHex>` hash instead of plaintext `CHAIRMAN_PASSWORD`. |
| `SESSION_SECRET` | Yes (prod) | Random in dev | Secret key (at least 32 characters) for signing session cookies. |
| `ALLOW_INSECURE_LOCAL_HTTP` | No | `false` | Keep `false` in public deployments. Only set `true` when testing a production container over plain local `http://localhost`. |
| `DEFAULT_MAX_MODEL_CALLS_PER_MEETING` | No | `25` | Default per-meeting Gemini API call cap. |
| `HARD_MAX_MODEL_CALLS_CAP` | No | `50` | Maximum allowed per-meeting call cap in the UI. |
| `DEFAULT_MAX_RESPONSE_WORDS` | No | `180` | Default target maximum words per AI turn. |

> **Fail-Safe Production Check**: When `NODE_ENV=production`, the server refuses to start unless `CHAIRMAN_USERNAME`, `CHAIRMAN_PASSWORD` (or `CHAIRMAN_PASSWORD_HASH`), and a 32+ character `SESSION_SECRET` are configured.

### Generating a Strong `SESSION_SECRET` and `CHAIRMAN_PASSWORD_HASH`

Run with Node.js 22:

```bash
# Generate a 64-char SESSION_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Generate a scrypt password hash for CHAIRMAN_PASSWORD_HASH
node -e "const c=require('crypto'); const s=c.randomBytes(16).toString('hex'); const p='YOUR_STRONG_PASSWORD'; const h=c.scryptSync(p,s,64).toString('hex'); console.log('scrypt$' + s + '$' + h)"
```

---

## Self-Hosting on a Debian VPS (Docker Compose + HTTPS)

1. **Install Docker & Docker Compose** on your Debian 12 VPS, then clone or copy this project to `/opt/boardroom`.
2. **Create `.env` and `./data`**:
   ```bash
   cp .env.example .env
   mkdir -p data
   chmod 700 data
   ```
   Fill in `GEMINI_API_KEY`, `CHAIRMAN_USERNAME`, `CHAIRMAN_PASSWORD` (or `CHAIRMAN_PASSWORD_HASH`), and `SESSION_SECRET` in `.env` (`chmod 600 .env`).
3. **Start the container** (binds strictly to `127.0.0.1:3000`):
   ```bash
   docker compose up -d --build
   ```
4. **Configure HTTPS Reverse Proxy (Required for Public Deployment)**:
   Production mode requires HTTPS (`X-Forwarded-Proto: https`). Place Caddy or Nginx in front of `127.0.0.1:3000`.

   Example **Caddyfile** (`/etc/caddy/Caddyfile`):
   ```caddy
   boardroom.yourdomain.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```
   Caddy automatically provisions Let's Encrypt TLS certificates and forwards `X-Forwarded-Proto: https`.

---

## Backup & Restore (SQLite)

Because SQLite runs in WAL mode (`boardroom.db`, `boardroom.db-wal`, `boardroom.db-shm`), always use SQLite's online backup command rather than copying raw files while writes may occur:

```bash
# Create a consistent timestamped backup
mkdir -p backups
docker compose exec boardroom sqlite3 /app/data/boardroom.db ".backup '/app/data/backup-$(date +%F-%H%M).db'"
mv ./data/backup-*.db ./backups/

# Restore from a backup
docker compose stop boardroom
cp ./backups/backup-YYYY-MM-DD-HHMM.db ./data/boardroom.db
rm -f ./data/boardroom.db-wal ./data/boardroom.db-shm
docker compose start boardroom
```

---

## REST API Surface (FastAPI-Compatible Contract)

All endpoints live under `/api/*` using standard JSON payloads so the Express backend can be swapped for Python FastAPI without changing the React frontend:

- `GET /api/health` — Public health & config booleans (no secrets).
- `GET /api/auth/session` — Current Chairman auth status.
- `POST /api/auth/setup` — One-time preview setup (disabled when env credentials exist or in production).
- `POST /api/auth/login` — Authenticate Chairman and issue `HttpOnly` signed session cookie.
- `POST /api/auth/logout` — Clear session cookie.
- `GET /api/employees` — List the 10 corporate AI role definitions.
- `GET /api/dashboard` — KPI counts, recent meetings, pending proposals, active/suggested tasks.
- `GET /api/meetings` / `POST /api/meetings` — List or create meetings.
- `GET /api/meetings/:id` — Full meeting detail, transcript, proposals, and tasks.
- `POST /api/meetings/:id/agenda` — CEO proposes agenda via Gemini.
- `POST /api/meetings/:id/start` | `pause` | `resume` — Lifecycle transitions.
- `POST /api/meetings/:id/turn` — Execute next (or targeted `roleId`) executive turn via Gemini.
- `POST /api/meetings/:id/chairman-message` — Record Chairman message & generate contextual executive reply.
- `POST /api/meetings/:id/end` — Close session and generate CEO closing summary + Company Secretary minutes.
- `GET /api/proposals` / `PATCH /api/proposals/:id` — List proposals or record Chairman `approved`/`rejected` decision.
- `GET /api/tasks` / `PATCH /api/tasks/:id` — List or update internal task status.

---

## Security & Governance Notes

- `GEMINI_API_KEY` is read exclusively on the server and never sent to the browser or written to logs.
- AI agents have **no shell access, no arbitrary code execution, no filesystem access, and no external API/email tools**.
- Approving a proposal updates its status in SQLite only; external execution remains strictly manual under Chairman control.
- Database files are never exposed over a network port.

---

## Known Limitations & Planned Work

- **Planned (Voice & Audio)**: This MVP is strictly **text-only**. Future releases plan to add optional text-to-speech playback per executive persona and real-time voice input/output controls.
- **Single-Tenant**: Designed for one human Chairman; multi-user RBAC and concurrent multi-human board sessions are out of scope for this MVP.
- **Ephemeral AI Studio Preview Disk**: Preview mode uses local SQLite inside the container; deploy via Docker Compose on a VPS for durable persistence.

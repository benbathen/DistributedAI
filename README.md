# ComputeShare AI

ComputeShare AI is a decentralized, community-powered AI computing platform built with Angular 21 (Standalone Components), TypeScript, Node.js/Express, SQLite, WebSockets + REST heartbeat failover, Web Workers, WebGPU, and WebLLM (`@mlc-ai/web-llm`).

Users voluntarily contribute unused browser GPU compute to run open-source AI models, earn non-cash computing credits for completed and accepted tasks, and spend credits on distributed requests—or run models locally on their own GPU for free.

---

## Core Architecture

- **Zero Paid AI APIs**: No Gemini, OpenAI, or Anthropic API calls exist anywhere in the codebase. The server never performs AI inference itself.
- **Verified Free WebLLM Models**:
  - `Qwen2.5-0.5B-Instruct-q4f16_1-MLC` (~945 MB VRAM, Apache-2.0)
  - `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` (~1,630 MB VRAM, Apache-2.0)
  - Modular `InferenceEngine` interface (`src/app/services/inference-engine.ts`) designed so additional Qwen, Gemma, Llama, Phi, Whisper, and image-generation adapters can be plugged in without refactoring the scheduler or UI.
- **Real WebGPU + Isolated Web Worker**:
  - Model weights download directly from Hugging Face / MLC CDN into browser cache storage after explicit user consent.
  - Inference executes inside `src/app/workers/webllm.worker.ts` using `CreateWebWorkerMLCEngine`.
  - If WebGPU is unavailable, an explicit hardware compatibility error is displayed. No mock AI responses are ever substituted.
- **Server-Authoritative Job Scheduler & Atomic Credit Ledger**:
  - Persistent SQLite database (`db/schema.sql`, initialized automatically in `src/server/db.ts`) with `WAL` mode, foreign keys, and `CHECK (credit_balance >= 0)`.
  - Atomic `db.transaction(...)` settlement:
    - Signup bonus: `+100` demonstration test credits (nontransferable, non-cash).
    - Distributed job cost: `-10` credits reserved upfront with `UNIQUE(requester_id, client_request_id)` duplicate submission protection.
    - Accepted completion: `+8` credits awarded to the worker owner, `+2` credits recorded as a platform fee.
    - Local GPU processing: `0` credits.
    - Self-processing prevention: The scheduler enforces `worker.user_id != job.requester_id`.
    - Worker heartbeats (5s / 15s timeout), job leases (60s auto-extended on heartbeat), automatic reassignment on disconnect/failure, and automatic credit refunds on cancellation or permanent failure.
- **Security & Validation Boundaries**:
  - Passwords hashed with Node `crypto.scrypt` + per-user random salt and constant-time verification.
  - Signed HMAC-SHA256 `Authorization: Bearer` tokens held in JS memory (allowing independent sessions in separate tabs).
  - Rate limiting on authentication and job submission routes.
  - **Important Validation Disclosure**: Completed results undergo *basic server-side validation* (schema, active lease ownership, non-empty output, length/token ceilings, anti-self-dealing). This MVP does **not** implement cryptographic or zero-knowledge proof of inference.
  - **Privacy Disclosure**: Distributed mode is intended for non-confidential text because remote browser workers can inspect prompts they execute. Use **Free Local Mode** for confidential prompts.

---

## Local Development

### Prerequisites

- Node.js 20.19+ or 22+
- A WebGPU-capable browser (Google Chrome 113+ or Microsoft Edge 113+) with Hardware Acceleration enabled.

### Setup & Run

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (optional for local dev)
cp .env.example .env

# 3. Start the full-stack Angular + Express + WebSocket dev server on port 3000
npm run dev
```

Open `http://localhost:3000` in your browser.

### Automated Tests

Run the backend distributed scheduler, atomic credit settlement, disconnect reassignment, idempotency, and admin governance test suite:

```bash
npx vitest run src/server/scheduler.spec.ts
```

---

## Two-Browser Acceptance Test Guide

Because session tokens are stored in memory per tab, you can test two independent users either across two browser windows/profiles or two tabs pointing to `http://localhost:3000`:

1. **Tab / Browser A (Worker)**:
   - Open `Sign In` → `Create Account` and register `worker_alice` (starts with `100` demo credits).
   - Navigate to **Contribute Computing Power**.
   - Review hardware diagnostics, check both explicit consent disclosures, and click **Confirm Explicit Consent**.
   - Select `Qwen2.5-0.5B-Instruct-q4f16_1-MLC` and click **Start Computing**.
   - Wait for real WebLLM weight download and shader compilation to reach `100%` (worker status turns `idle`).
2. **Tab / Browser B (Requester)**:
   - Open `Sign In` → `Create Account` and register `requester_bob` (starts with `100` demo credits).
   - Navigate to **AI Chat**, confirm **Community Network (10 cr)** is active and `Compatible Workers Ready: 1`.
   - Submit a non-confidential prompt (e.g., *"Explain how WebGPU runs compute shaders in 3 bullet points."*).
3. **Verify Real Distributed Execution & Settlement**:
   - Browser A receives the job, executes real WebGPU inference on `Qwen2.5-0.5B-Instruct-q4f16_1-MLC`, streams live tokens, and returns the generated response.
   - Browser B displays the generated response and basic validation note.
   - Browser B's balance decreases from `100` to `90` credits (`-10`).
   - Browser A's balance increases from `100` to `108` credits (`+8`).
   - Platform fee of `2` credits is recorded in the database ledger.
4. **Admin Verification**:
   - Go to **Settings** → **Claim Initial Administrator Access** (locks automatically after first claim unless `ADMIN_PASSCODE` is set in `.env`), then open **Admin Panel** to inspect users, workers, jobs, credit totals, error logs, and disable controls.

---

## Production Deployment on Linode (Ubuntu 22.04 / 24.04 LTS)

WebGPU requires a **secure context (HTTPS)** on non-localhost domains. Deploy behind Nginx with TLS certificates from Let's Encrypt.

### 1. Provision Server & Install Dependencies

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git build-essential python3 nginx certbot python3-certbot-nginx sqlite3

# Install Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Install PM2 process manager globally
sudo npm install -g pm2
```

### 2. Clone, Configure & Build

```bash
sudo mkdir -p /var/www/computeshare-ai
sudo chown -R $USER:$USER /var/www/computeshare-ai
cd /var/www/computeshare-ai
git clone <your-repository-url> .

npm ci
npm run build
```

Create `/var/www/computeshare-ai/.env` with strong production secrets:

```bash
cat <<'EOF' > /var/www/computeshare-ai/.env
NODE_ENV=production
PORT=4000
APP_URL=https://computeshare.yourdomain.com
DATABASE_PATH=/var/www/computeshare-ai/data/computeshare.db
SESSION_SECRET=REPLACE_WITH_64_HEX_CHAR_RANDOM_SECRET
ADMIN_PASSCODE=REPLACE_WITH_STRONG_ADMIN_PASSCODE
EOF
chmod 600 /var/www/computeshare-ai/.env
```

Generate a strong `SESSION_SECRET` with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Run Under PM2 (Single Instance for SQLite Write Safety)

```bash
pm2 start dist/app/server/server.mjs \
  --name computeshare-ai \
  --cwd /var/www/computeshare-ai \
  --env-file /var/www/computeshare-ai/.env \
  --instances 1

pm2 save
pm2 startup
```

*(Because SQLite is file-based and the WebSocket worker registry is in-process, keep `--instances 1` on a single Linode node.)*

### 4. Configure Nginx Reverse Proxy (HTTP + WebSocket `/api/ws`)

Create `/etc/nginx/sites-available/computeshare`:

```nginx
server {
    listen 80;
    server_name computeshare.yourdomain.com;

    location /api/ws {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable the site and provision HTTPS with Certbot:

```bash
sudo ln -s /etc/nginx/sites-available/computeshare /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d computeshare.yourdomain.com
```

### 5. Automated SQLite Backups

Schedule an online WAL-safe daily backup via cron:

```bash
mkdir -p /var/backups/computeshare
(crontab -l 2>/dev/null; echo "0 3 * * * sqlite3 /var/www/computeshare-ai/data/computeshare.db \".backup '/var/backups/computeshare/computeshare-\$(date +\%F).db'\"") | crontab -
```

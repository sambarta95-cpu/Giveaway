# 🎁 @mygwagentbot — Telegram Giveaway Bot & Weighted Roulette Mini App

A complete, production-ready Telegram Giveaway Hosting Bot & Interactive Mini App (`t.me/mygwagentbot/giveaway`) inspired by **@beem** and **@perks**, designed for 1-click deployment from **GitHub → Railway**.

---

## ✨ Key Features

1. **Telegram Mini App (`https://t.me/mygwagentbot/giveaway`)**
   - Full giveaway studio inside Telegram with strict `initData` HMAC-SHA256 authentication.
   - Deep-link routing via `startapp`:
     - `gw_<id>` → Participant Join & Bonus Entries screen
     - `roulette_<id>` → Live Weighted Roulette Arena
     - `ref_<id>_<userId>` → Referral entry link
     - `manage_<id>` → Host Dashboard
2. **Multi-Channel Requirements & Bonus Entries**
   - Require participants to join any number of public (`@channel`) or private (`-100...` + invite link) Telegram channels via live `getChatMember` verification.
   - Add **Bonus Entry Channels** (e.g., join `@sponsor` for `+3 entries`, `+5 entries`) plus **Referral Bonuses** (`+N entries` per friend with configurable max cap).
   - Optional automatic re-verification of required channels at draw time so channel-leavers cannot win.
3. **Interactive Weighted Roulette Wheel**
   - High-DPI HTML5 Canvas roulette wheel where every participant's slice angle is strictly proportional to their total entry weight (`user_entries / total_entries`).
   - Cryptographically fair server-side draw (`crypto.randomInt`) synced via **Server-Sent Events (SSE)** so every participant watching sees the live spin land on the exact winning ticket!
   - Includes tick sound effects (Web Audio API), Telegram haptic feedback, confetti celebration, live pointer ticker, Demo Spin while active, and Replay Official Spin after the draw.
4. **Styled Multi-Sheet Excel Export (`.xlsx`)**
   - Host can export anytime via Mini App (`Send Excel to Bot DM` or direct `.xlsx` download) or via `@mygwagentbot` (`/export <id>` or host control button).
   - Includes **3 formatted worksheets**: `Participants` (with win chance %, bonus breakdown, formulas & filters), `Giveaway Summary`, and `Draw & Reroll Log`.
5. **Reroll & Customizable Default Template**
   - Reroll all winners or specific slots with automatic exclusion of previous winners and full audit logging.
   - Customize your personal default HTML post template with live placeholder chips (`{{title}}`, `{{prize}}`, `{{end_time_utc}}`, `{{required_channels_block}}`, `{{bonus_channels_block}}`, etc.), plus save unlimited named templates.
6. **Direct Connection with `@mygwagentbot`**
   - Add `@mygwagentbot` as an Admin to your channel(s) — they auto-sync into the Mini App dropdown.
   - Send a private preview to your Bot DM or click **Post & Activate** to publish the giveaway immediately with live-updating buttons and a private Host Control Card.
7. **Strict UTC Timings & Anytime Early End**
   - All timers, schedules, Telegram posts, and Excel timestamps use strict **UTC**.
   - Automatic background UTC scheduler ends giveaways on time, and hosts can click **End Now** anytime from the Mini App or `@mygwagentbot`.
8. **Custom Pictures + 6 Built-in Picture Themes**
   - Upload custom banner images directly in the Mini App (persisted safely in PostgreSQL so Railway redeploys never lose images), paste an image URL, or pick from **6 built-in 1200×630 high-res banner themes**.

---

## 🚀 Deploy to Railway from GitHub (Step-by-Step)

### Step 1: Upload to GitHub
1. Unzip `mygwagentbot-giveaway.zip`.
2. Create a new GitHub repository (public or private) and push all files from inside `mygwagentbot-giveaway/` to your repo root (`package.json`, `railway.json`, `src/`, `public/`, etc.).

### Step 2: Deploy on Railway
1. Go to [railway.com](https://railway.com) → **New Project** → **Deploy from GitHub repo** → select your repository.
2. Inside your Railway project canvas, click **+ Create** → **Database** → **Add PostgreSQL**.
3. Click your Node.js app service → **Settings** → **Networking** → click **Generate Domain** to get your public HTTPS URL (e.g., `https://mygwagentbot-production.up.railway.app`).
4. Open your app service → **Variables** tab → add:

| Variable | Value |
| --- | --- |
| `BOT_TOKEN` | Your bot token from `@BotFather` for `@mygwagentbot` |
| `BOT_USERNAME` | `mygwagentbot` |
| `MINI_APP_SHORT_NAME` | `giveaway` |
| `WEBAPP_URL` | `https://your-generated-domain.up.railway.app` |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `BOT_MODE` | `webhook` |

5. Click **Deploy**. Check **View Logs** — you should see:
   - `[DB] Connected to PostgreSQL and verified schema.`
   - `[Bot] Webhook registered at https://.../webhook/...`
   - Visit `https://your-generated-domain.up.railway.app/health` to confirm `{ "ok": true }`.

### Step 3: Link the Direct Link Mini App in `@BotFather`
To activate **`http://t.me/mygwagentbot/giveaway`**:
1. Open **@BotFather** in Telegram.
2. Send `/newapp` → select `@mygwagentbot`.
3. Follow the prompts:
   - **Title:** `Giveaway Studio`
   - **Description:** `Host interactive giveaways with bonus channels & weighted roulette`
   - **Photo:** Upload any 640×360 banner (you can use `public/themes/cyber_neon.png`)
   - **Web App URL:** `https://your-generated-domain.up.railway.app/giveaway`
   - **Short Name:** `giveaway`
4. Optional (for Menu Button): `/mybots` → `@mygwagentbot` → **Bot Settings** → **Menu Button** → set URL to `https://your-generated-domain.up.railway.app/giveaway`.

### Step 4: Connect Your Channels
1. Add `@mygwagentbot` as an **Administrator** (with *Post Messages* & *Edit Messages* permissions) to:
   - The channel where you want giveaways posted, AND
   - Any required or bonus channels you want verified.
2. Open **`https://t.me/mygwagentbot/giveaway`** — your channel appears automatically, ready to post!

---

## 💻 Local Development

```bash
npm install
cp .env.example .env
# Add BOT_TOKEN in .env (set BOT_MODE=polling for local testing)
npm run dev
```

If `DATABASE_URL` is left empty locally, the app automatically falls back to `data/local-db.json` so you can test immediately without installing Postgres.

---

## 🤖 Bot Commands (`@mygwagentbot`)

- `/start` — Open Giveaway Studio Mini App & main menu
- `/mygiveaways` — View your hosted giveaways & IDs
- `/channels` — View channels connected to the bot
- `/export <giveaway_id>` — Receive the `.xlsx` participants spreadsheet in DM
- `/end <giveaway_id>` — End an active giveaway early and pick winner(s)
- `/reroll <giveaway_id>` — Reroll winner(s) for an ended giveaway
- `/utc` — Display exact current UTC time

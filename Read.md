# Google Sheets Webhook Automation

A **production-ready, scalable** full-stack web application that monitors Google Sheets for new rows and automatically dispatches that data to external webhook endpoints via a decoupled, multi-process architecture.

## 🏗 Architecture Overview

This project is split into **three independent backend processes** and a **React frontend**, designed to scale horizontally without race conditions or duplicate syncs.

```
┌──────────────────────┐      ┌──────────────────────┐      ┌──────────────────────┐
│   scheduler.js       │      │      index.js         │      │     worker.js        │
│                      │      │   (API Server)        │      │                      │
│  Every 60s, fetches  │─────▶│  Express REST API     │      │  BullMQ Worker       │
│  active automations  │      │  for OAuth + CRUD     │      │  Concurrently runs   │
│  and enqueues a      │      │                       │      │  syncAutomation()    │
│  BullMQ job for each │      │  /sync/:id can also   │      │  for each queued job │
└──────────────────────┘      │  manually trigger     │      └──────────────────────┘
         │                    │  syncAutomation()     │               ▲
         ▼                    └──────────────────────┘               │
┌──────────────────────┐                                             │
│   Redis (BullMQ)     │─────────────────────────────────────────────┘
│   Job Queue          │  Jobs dequeued by worker(s)
└──────────────────────┘
         │
         ▼
┌──────────────────────┐
│   MongoDB Atlas      │
│   (Automation docs)  │
└──────────────────────┘
```

## 🚀 Features

### Scalability Improvements
| Problem (Before) | Solution (After) |
|---|---|
| `setInterval` inside Express (no HA) | Separate `scheduler.js` process — safe to have only one |
| Sequential sheet processing in a `for` loop | BullMQ worker with up to **10 concurrent** sync jobs |
| Fetch entire sheet every minute | Fetch **column A only** to count; then fetch **only new rows** by exact range |
| Sequential webhook dispatch (`await` in loop) | **`Promise.allSettled()`** — all webhooks fire in parallel |
| Self-calling via `axios.get('/sync/:id')` | `syncAutomation()` exported and called directly — zero HTTP overhead |
| Wrong API endpoint in frontend (`/sync/`) | Fixed to `/sync-list/` |

### Core Features
- **Google OAuth2 Flow**: Securely authenticates users to read their Google Sheets.
- **MongoDB (Mongoose)**: Stores automation configs and sync row bookmarks.
- **BullMQ Job Queue**: Reliable, Redis-backed job queue with job deduplication.
- **Concurrent Sync Engine**: Processes up to 10 sheets simultaneously per worker instance.
- **Range-Based Fetching**: Only retrieves genuinely new rows from the sheet API.
- **Parallel Webhook Dispatch**: All webhook calls for a batch fire at the same time.

## 📁 Project Structure

```
├── Read.md                  # This file
├── backend/
│   ├── index.js             # Express API server + exported syncAutomation()
│   ├── scheduler.js         # Enqueues BullMQ sync jobs every 60 seconds
│   ├── worker.js            # BullMQ worker — processes sync jobs (concurrency: 10)
│   ├── queues/
│   │   └── syncQueue.js     # Shared BullMQ Queue + Redis connection
│   ├── .env                 # Environment variables (not committed)
│   └── package.json
└── frontend/
    ├── src/
    │   ├── App.jsx          # Dashboard UI
    │   ├── api.js           # Axios API client
    │   └── ...
    └── vite.config.js
```

## 🛠 Prerequisites

- **Node.js** v18+
- **MongoDB Atlas** (or local MongoDB)
- **Redis** v6+ (local or cloud)
  - Local: `brew install redis && brew services start redis`
  - Cloud: [Upstash](https://upstash.com) (free tier available)
- **Google Cloud Console**: Google Sheets API + OAuth2 credentials

## ⚙️ Setup & Installation

### 1. Environment Variables

Create/update `backend/.env`:

```env
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3000/oauth2callback
MONGODB_URI=your_mongodb_connection_string
REDIS_URL=redis://localhost:6379
PORT=3000
```

### 2. Install Backend Dependencies

```bash
cd backend
npm install
```

### 3. Run the Three Backend Processes

Each runs as a separate process (open three terminal tabs):

```bash
# Tab 1 — API Server (handles HTTP/OAuth/CRUD)
node index.js

# Tab 2 — Scheduler (enqueues sync jobs every 60s)
node scheduler.js

# Tab 3 — Worker (processes jobs from the queue, concurrency: 10)
node worker.js
```

Or use the npm scripts:
```bash
npm run start:server
npm run start:worker
npm run start:scheduler
```

### 4. Run the Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

## 📖 How the Sync Works

1. **OAuth Login**: User signs in with Google. A refresh token is stored in MongoDB.
2. **Create Automation**: User selects a sheet, a tab (subsheet), and provides a webhook URL.
3. **Scheduler fires every 60s**: Finds all active automations, enqueues a **deduplicated** BullMQ job for each (same job ID = no duplicates even with multiple scheduler instances).
4. **Worker picks up jobs**: Processes up to 10 sheets concurrently. For each:
   - Fetches only column A to get the current row count (cheap).
   - If the row count exceeds the `lastSeenRow` bookmark, fetches **only** the new rows.
   - Fires all webhook POST requests **concurrently** via `Promise.allSettled()`.
   - Updates the `lastSeenRow` bookmark in MongoDB.

## 📡 API Reference

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/login` | Redirects to Google OAuth |
| `GET` | `/oauth2callback` | Google OAuth callback, saves refresh token |
| `GET` | `/get-tabs/:userId?sheetId=` | Returns available tabs in a sheet |
| `GET` | `/create-automation` | Creates a new sync automation |
| `GET` | `/sync-list/:userId` | Lists all automations for a user |
| `DELETE` | `/delete/:id` | Deletes an automation |
| `PATCH` | `/toggle/:id?active=` | Toggles active/paused state |
| `GET` | `/sync/:id` | Manually triggers sync for one automation |

## 🔁 Horizontal Scaling

- **API Server** (`index.js`): Stateless — run as many instances as needed behind a load balancer.
- **Worker** (`worker.js`): BullMQ's Redis-based locking guarantees each job is processed by exactly one worker. Add more worker instances to increase throughput.
- **Scheduler** (`scheduler.js`): Run as a single instance. BullMQ's `jobId`-based deduplication prevents duplicate jobs even if accidentally started twice.

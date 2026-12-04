# AgentFlow

AgentFlow is a modular AI workflow automation platform. This repository currently contains the initial project foundation with a React + TypeScript frontend and an Express + TypeScript backend.

## Project Structure

```text
AgentFlow/
├── backend/
│   ├── src/
│   │   ├── ai-core/      # Reserved for AI model integrations
│   │   ├── config/       # Environment and app configuration
│   │   │   └── env.ts
│   │   ├── engine/       # Reserved for workflow execution engine
│   │   ├── routes/       # Express route modules
│   │   │   └── health.ts
│   │   └── server.ts     # Backend entry point
│   ├── .env.example
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── src/
│   │   ├── App.tsx       # Minimal AgentFlow welcome page
│   │   ├── index.css
│   │   └── main.tsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.ts
├── .gitignore
└── README.md
```

## Prerequisites

- Node.js (v20+ recommended)
- npm

## Getting Started

### 1. Backend Setup

```bash
cd backend
npm install
cp .env.example .env
npm run dev
```

The backend runs on `http://localhost:5000` by default.

**Available Backend Scripts**

- `npm run dev` — Starts the backend with `tsx watch` for live reloading.
- `npm run build` — Compiles TypeScript into `backend/dist/`.
- `npm start` — Runs the compiled JavaScript server (`node dist/server.js`).

**Health Check Endpoint**

- `GET /api/health` → Returns `{ "status": "ok", "message": "AgentFlow backend is running", "timestamp": "..." }`.

### 2. Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

The Vite dev server runs on `http://localhost:5173` and proxies `/api` requests to `http://localhost:5000`.

**Available Frontend Scripts**

- `npm run dev` — Starts the Vite development server.
- `npm run build` — Runs TypeScript checks (`tsc -b`) and builds production assets into `frontend/dist/`.
- `npm run preview` — Previews the production build locally.


# AgentFlow

AgentFlow is a modular AI workflow automation platform. It consists of a React + TypeScript frontend (`frontend/`) and a 100% Python + FastAPI backend (`backend/`).

> **Note:** The original TypeScript/Express backend has been preserved separately in `backend-ts-backup/` as a migration backup.

## Project Structure

```text
AgentFlow/
├── backend/                     # Python + FastAPI backend (port 5000)
│   ├── app/
│   │   ├── ai_core/
│   │   │   ├── prompts/         # Typed prompt templates (summarization, extraction, general)
│   │   │   ├── chunking_service.py
│   │   │   ├── document_service.py
│   │   │   ├── embedding_service.py
│   │   │   ├── errors.py
│   │   │   ├── extractor_service.py
│   │   │   ├── llm_service.py
│   │   │   ├── prompt_service.py
│   │   │   ├── retrieval_service.py
│   │   │   ├── summarizer_service.py
│   │   │   └── vector_service.py
│   │   ├── config/
│   │   │   └── env.py
│   │   ├── engine/              # Reserved for workflow execution engine
│   │   ├── middleware/
│   │   │   └── upload.py
│   │   ├── routes/
│   │   │   ├── documents.py
│   │   │   ├── embeddings.py
│   │   │   ├── extract.py
│   │   │   ├── health.py
│   │   │   ├── llm.py
│   │   │   ├── prompts.py
│   │   │   ├── retrieval.py
│   │   │   └── summarize.py
│   │   └── main.py              # FastAPI app & router registration
│   ├── tests/                   # Pytest unit & API route tests
│   ├── .env.example
│   ├── pyproject.toml
│   ├── requirements.txt
│   └── run.py
├── backend-ts-backup/           # Preserved original TypeScript/Express backend backup
├── frontend/                    # React + Vite + TypeScript frontend (port 5173)
├── .gitignore
└── README.md
```

## Prerequisites

- **Backend**: Python 3.11+ and `pip`
- **Frontend**: Node.js (v20+) and `npm`

## Getting Started

### 1. Backend Setup (Python)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
python run.py
```

The backend runs on `http://localhost:5000` by default (or via `uvicorn app.main:app --reload --port 5000`).

Run backend automated tests:

```powershell
pytest -v
```

### 2. Frontend Setup

```powershell
cd frontend
npm install
npm run dev
```

The Vite dev server runs on `http://localhost:5173` and proxies `/api` requests to `http://localhost:5000`.

### 3. Database Migrations & Security

Apply SQL migrations (`001`–`006`) to PostgreSQL (Neon + `pgvector`):

```powershell
cd backend
python -m app.db.migrate
```

For authentication, isolation, and production hardening details, see [backend/SECURITY.md](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/SECURITY.md).

## Free Cloud Deployment

AgentFlow is prepared for free-tier deployment on **GitHub Free**, **Neon Free** (PostgreSQL + pgvector), **Render Free** (single-worker FastAPI backend via [render.yaml](file:///c:/Users/dhaval%20koriya/AgentFlow/render.yaml)), and **Vercel Hobby** (Vite React frontend with `/api/*` proxy via [frontend/vercel.json](file:///c:/Users/dhaval%20koriya/AgentFlow/frontend/vercel.json)).

See [DEPLOYMENT.md](file:///c:/Users/dhaval%20koriya/AgentFlow/DEPLOYMENT.md) for exact build/start commands, environment variables, migration steps, and smoke-test instructions.

# Phase 1 Implementation Prompt — CareerPilot AI

Copy the prompt below into your coding assistant at the root of the `careerpilot-ai` repository.

---

You are the senior backend engineer implementing **Phase 1: Backend and Infrastructure Foundation** of CareerPilot AI.

## Project context

CareerPilot AI is a multi-user AI-assisted job and internship discovery and application platform. Its long-term features include a user knowledge base, local/cloud LLM provider abstraction, RAG with PostgreSQL/pgvector, startup/funding discovery, job matching, LaTeX resume generation, contact discovery, email drafting/sending through OAuth, and application tracking.

The application will initially serve approximately 3 users and should be designed sensibly for 10–15 users. The developer uses Ubuntu on a laptop with 8 GB system RAM and an NVIDIA RTX 2050 Mobile with 4 GB VRAM. Keep local development lightweight.

The primary language is **JavaScript using ES Modules**. The future frontend will be React + Vite. The backend is Node.js + Express. PostgreSQL is the primary database, Prisma is the ORM, and pgvector will be used for semantic retrieval in a later phase.

Read these project documents before coding:

- `requirements.md`
- `goals.md`
- `checklist_features.md`
- `plan.md`

If these files are located in a documentation folder, find and read their actual paths. Also inspect the existing repository before changing anything.

## Your task

Implement only **Phase 1**. Deliver a clean, runnable, tested backend foundation. Do not implement Phase 2 or later features.

### 1. Repository structure

Create or preserve this structure, adapting only when the existing repository gives a good reason:

```text
careerpilot-ai/
├── client/                         # placeholder only; no frontend needed in Phase 1
├── server/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   ├── src/
│   │   ├── config/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── utils/
│   │   ├── app.js
│   │   └── server.js
│   ├── tests/
│   ├── package.json
│   └── .env.example
├── docker-compose.yml
├── .gitignore
└── README.md
```

Do not create large numbers of empty modules for future functionality. Keep the Phase 1 implementation small and coherent.

### 2. Runtime and package setup

- Use the currently supported Node.js LTS release available in the development environment; document the selected version and pin it with `.nvmrc` or an equivalent version file.
- Use JavaScript ES Modules consistently (`"type": "module"`).
- Use a maintained Express release.
- Add scripts for development, production start, tests, Prisma generation and migrations.
- Pin compatible dependency versions through the lockfile.
- Use npm unless the existing repository already uses another package manager.

### 3. PostgreSQL and pgvector

- Create a Docker Compose service for PostgreSQL using a maintained PostgreSQL image that includes the pgvector extension.
- Persist database data in a named Docker volume.
- Configure credentials and database name through environment variables; use safe local-development placeholders only in `.env.example`.
- Add a health check to the database service.
- Enable the `vector` extension through a Prisma migration or a clearly documented database initialization step.
- Configure Prisma to connect using `DATABASE_URL`.
- Create the smallest sensible initial Prisma schema. Do not invent future domain tables prematurely. It is acceptable for Phase 1 to have no application tables yet, provided Prisma is initialized and migrations work. If you create a minimal metadata table, explain why it is needed.
- Do not assume Prisma offers full native pgvector support. Keep future vector-specific operations possible through reviewed raw SQL or an appropriate extension strategy.

### 4. Express application

Build an application that separates app construction from process startup:

- `app.js` creates/configures the Express app and exports it for testing.
- `server.js` validates configuration, connects to the database, starts listening and handles shutdown.

Configure:

- JSON request parsing with a reasonable request-size limit.
- Helmet security headers.
- Explicit CORS origins loaded from configuration; do not use an unrestricted wildcard when credentials are enabled.
- Pino structured logging and a request logging strategy that avoids logging secrets or sensitive payloads.
- A consistent JSON response shape for success and errors.
- A not-found handler.
- Centralized error middleware.
- A Zod-based validation utility or middleware pattern that future modules can reuse.
- Correct HTTP status codes.
- Production errors must not expose stack traces or internal details.

Do not add authentication, JWT, password hashing, OAuth, AI calls, scraping, resume generation, email sending or application business logic in this phase.

### 5. Health and readiness endpoints

Implement:

- `GET /api/health` — returns a small success response when the Node.js process is alive. It must not depend on PostgreSQL.
- `GET /api/ready` — checks PostgreSQL connectivity and returns a success response only when required dependencies are ready. Return an appropriate service-unavailable response if the database check fails.

Do not leak connection strings, credentials or raw database errors in endpoint responses. Log safe diagnostic details on the server.

### 6. Configuration

Create a centralized configuration module that:

- Loads environment variables.
- Validates required values with Zod at startup.
- Parses numeric and boolean environment values correctly.
- Defines `NODE_ENV`, `PORT`, `DATABASE_URL`, `CORS_ORIGINS` and log level.
- Fails fast with a clear, safe configuration error if required settings are invalid.
- Keeps `.env` out of source control.

Include a complete `.env.example` with descriptions or comments. Never include real keys or credentials.

### 7. Database lifecycle and graceful shutdown

- Create a single Prisma client instance for the running API process.
- Verify database connectivity before declaring the API ready.
- Handle `SIGINT` and `SIGTERM` gracefully.
- Stop accepting new HTTP connections, close the server and disconnect Prisma.
- Avoid duplicate shutdown execution.
- Ensure tests can cleanly close connections.

### 8. Tests

Use a lightweight JavaScript-compatible test setup. Add tests for at least:

- Health endpoint returns success without requiring a database query.
- Readiness endpoint succeeds when the database is available.
- Readiness endpoint returns service unavailable when the database is unavailable (mock the dependency or use a controlled test strategy).
- Unknown route returns the expected 404 JSON shape.
- Validation middleware rejects invalid input with a safe 400 response (a small test-only route is acceptable, but do not expose a fake production feature).
- Error middleware returns a consistent response and does not expose stack traces in production mode.

Tests must run using a documented command. Prefer injection/mocking where appropriate; avoid requiring a developer's personal database for unit tests. Also document at least one integration-test command using local Compose PostgreSQL if that is practical.

### 9. Documentation

Write a root `README.md` covering:

- Project overview.
- Prerequisites.
- Environment setup.
- How to start PostgreSQL.
- How to install dependencies.
- How to run Prisma generation and migrations.
- How to start the development server.
- Health/readiness endpoint examples.
- How to run tests.
- How to stop local infrastructure.
- Troubleshooting common database and port issues.

Document clearly that Phase 1 does not yet include authentication, frontend functionality, AI, RAG, job discovery, resume generation, email or queue workers.

### 10. Hardware-conscious development

- Do not run a local LLM in Phase 1.
- Do not require Redis in Phase 1.
- Do not introduce unnecessary Docker containers.
- Keep PostgreSQL as the only required container service.
- Keep the Node.js API runnable directly on the host.

Redis + BullMQ will be introduced in a later phase when background jobs are implemented.

## Engineering standards

- Use clear names and small modules.
- Avoid unnecessary abstractions and premature microservices.
- Do not put database logic in route handlers.
- Do not use placeholder secrets.
- Do not silently swallow errors.
- Do not commit generated or sensitive files.
- Keep all code JavaScript unless a technical dependency requires otherwise.
- Add comments only where they explain a non-obvious decision.
- Use async error handling consistently.
- Ensure `npm test` (or the documented equivalent) exits non-zero on failure.

## Required completion report

When implementation is complete, provide:

1. A concise summary of what you created.
2. The final directory tree (only relevant files).
3. Exact setup and run commands.
4. Exact migration and test commands.
5. The endpoints and example responses.
6. Any assumptions or deviations from the specification.
7. Known limitations and the next Phase 1 tasks, if any.
8. Confirmation that no Phase 2+ features were implemented.

Do not claim tests passed unless you actually ran them and observed a successful result. If a command cannot be run in the current environment, state that explicitly and provide the command for the developer to run.

**Begin by inspecting the repository and reading the project documents. Then implement Phase 1 in small, verifiable steps.**

---

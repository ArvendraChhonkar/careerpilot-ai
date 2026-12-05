# CareerPilot AI

CareerPilot AI is a modular-monolith backend for a multi-user job and internship discovery and application-assistance platform. Phase 1 provides the tested Express foundation (PostgreSQL with pgvector, Prisma migrations, configuration validation, structured logging, health/readiness probes); Phase 2 adds secure multi-user authentication; Phase 3 adds the user knowledge base — profiles, education, skills, projects, experience, achievements, certifications, publications, career preferences, document storage/extraction and GitHub import. Phase 4 adds the provider-neutral AI gateway (Ollama local, Gemini cloud) and a user-scoped pgvector retrieval layer with grounded, cited answers. Phase 5 adds a startup and job discovery engine: funding RSS ingestion with source evidence, Greenhouse/Lever/Ashby job sync with freshness tracking, and a PostgreSQL-backed worker. Phase 6 adds deterministic, explainable job matching against each user's knowledge base. Phase 7 adds resume intelligence: AI-drafted, evidence-checked content rendered through a controlled LaTeX template and compiled to a private PDF.

## Current scope

**Implemented:** backend foundation, authentication (registration, login, short-lived access JWTs, rotating HTTP-only refresh cookies, logout, rate limiting, `GET /api/users/me`), the user knowledge base (see [Knowledge base](#knowledge-base)), the AI gateway with RAG (see [AI gateway and retrieval](#ai-gateway-and-retrieval-rag)), the startup/job discovery engine (see [Discovery engine](#discovery-engine-startups-and-jobs)), job matching (see [Job matching engine](#job-matching-engine)), and LaTeX resume generation (see [Resume generation](#resume-generation-latex)).

**Not implemented yet:** frontend functionality, contact discovery, email, and automatic applications. The client directory is only a placeholder. PostgreSQL is the only required container; the API and its file storage run on the host.

## Prerequisites

- Node.js 24.23.0 LTS (pinned in `.nvmrc`; install with a Node version manager such as nvm)
- npm (included with Node)
- Docker Engine with the Compose plugin

The project pins Node.js 24.23.0 LTS. If an older Node version is installed, install the pinned version before using the commands below (`npm` itself warns when the engine requirement is not met).

## Repository layout

```text
careerpilot-ai/
├── client/                     # placeholder for the future React + Vite app
├── server/
│   ├── prisma/
│   │   ├── schema.prisma       # auth, knowledge base and AI models
│   │   └── migrations/         # pgvector → auth → knowledge base → AI
│   ├── src/
│   │   ├── config/env.js       # Zod-validated environment loader
│   │   ├── middleware/         # validation, auth, Origin check, error handling
│   │   ├── modules/
│   │   │   ├── auth/           # password, tokens, service, controller, routes, limits
│   │   │   ├── users/          # GET /api/users/me
│   │   │   ├── profiles/ education/ skills/ projects/ experience/
│   │   │   ├── achievements/ certifications/ publications/ preferences/
│   │   │   ├── documents/      # upload, storage, text extraction
│   │   │   ├── github/         # public repository import
│   │   │   ├── shared/         # ownership-scoped repo/controller/router factories
│   │   │   ├── ai/             # gateway, settings/consent, routes
│   │   │   ├── discovery/      # runs, funding RSS, ATS adapters, SSRF-safe fetch, worker
│   │   │   ├── matching/       # scoring, eligibility, retrieval, explanations
│   │   │   ├── resumes/        # intelligence, rendering, compilation, templates, import
│   │   │   ├── rag/            # sources, chunking, indexing, retrieval, prompts
│   │   │   └── knowledge-base.js
│   │   ├── providers/
│   │   │   ├── storage/        # StorageProvider + LocalStorageProvider
│   │   │   └── ai/             # provider interfaces, ollama/, gemini/
│   │   ├── routes/health.js    # /api/health and /api/ready
│   │   ├── utils/              # logger, HttpError, safe-user, profile completion
│   │   ├── app.js              # builds and exports the Express app
│   │   ├── server.js           # process startup and graceful shutdown
│   │   └── worker.js           # discovery worker entry point (npm run worker)
│   ├── tests/
│   │   ├── unit/               # no database needed (in-memory Prisma fakes)
│   │   │   └── fixtures/       # generated PDF/DOCX samples
│   │   └── integration/        # needs the Compose database
│   ├── package.json
│   └── .env.example
├── docker-compose.yml
├── .nvmrc
├── .gitignore
└── README.md
```

## Local setup

From the project root:

```bash
nvm install
nvm use
cp server/.env.example server/.env
```

The example values are local-development placeholders only. Edit `server/.env` if your local database port or credentials differ. `.env` is ignored by Git.

Start PostgreSQL with pgvector. Compose reads `server/.env`, so the credentials match Prisma; the named `postgres_data` volume persists data:

```bash
docker compose --env-file server/.env up -d db
```

The database container listens on host port `5432`. To change it, set `POSTGRES_PORT` in `server/.env` and use the same host port in `DATABASE_URL`.

Install packages and generate Prisma Client:

```bash
cd server
npm ci
npm run prisma:generate
```

Apply the checked-in migrations to the local database:

```bash
npm run db:deploy
```

Seven migrations run in order: the Phase 1 pgvector extension (`CREATE EXTENSION IF NOT EXISTS vector`), the Phase 2 authentication tables (`User`, `RefreshToken`, `UserRole`), the Phase 3 knowledge-base tables, the Phase 4 AI settings plus `KnowledgeChunk` (with a hand-written `vector(768)` column and HNSW cosine index), the Phase 5 discovery tables, the Phase 6 matching tables, and the Phase 7 resume tables. The vector extension is enabled now without inventing future domain models; Prisma manages ordinary relational schema changes, while vector-specific operations can later use reviewed raw SQL where needed.

Start the API in development mode:

```bash
npm run dev
```

Or run the production process:

```bash
npm start
```

## Health and readiness

- `GET http://localhost:3000/api/health` checks that the Node process responds and does not query PostgreSQL.
- `GET http://localhost:3000/api/ready` checks PostgreSQL using Prisma and returns `503` if it is unavailable.

Example responses:

```json
{"success":true,"data":{"status":"ok"}}
```

```json
{"success":true,"data":{"status":"ready"}}
```

A dependency failure returns a safe response without database details:

```json
{"success":false,"error":{"code":"SERVICE_UNAVAILABLE","message":"A required service is unavailable."}}
```

Unknown routes return the standard error envelope:

```json
{"success":false,"error":{"code":"NOT_FOUND","message":"The requested resource was not found."}}
```

Try the endpoints with curl:

```bash
curl -i http://localhost:3000/api/health
curl -i http://localhost:3000/api/ready
```

## Tests and migrations

The unit suite uses Node's built-in test runner with injection (including an in-memory fake Prisma client for auth flows); it does not require PostgreSQL:

```bash
cd server
npm test
```

For real PostgreSQL integration checks (readiness, registration, duplicate conflict, login, refresh rotation and replay, logout, `/api/users/me`, rate limiting, and every knowledge-base module including document storage and cascade deletion), start Compose, ensure `server/.env` has `DATABASE_URL`, `ACCESS_TOKEN_SECRET` and `CORS_ORIGINS`, apply the migrations, then run:

```bash
cd server
npm run db:deploy
npm run test:integration
```

Integration tests are skipped with a message when `DATABASE_URL` is not configured. They create accounts under a unique per-run email suffix and delete only those accounts afterwards (tokens cascade), so a shared development database is never wiped. `npm test` exits non-zero on any failure.

Migration commands:

```bash
npm run db:migrate  # create/apply migrations during local development
npm run db:deploy   # apply checked-in migrations in a deployed environment
npm run db:status   # show migration status
```

## Stop local infrastructure

Stop the container while preserving the named database volume:

```bash
docker compose down
```

To intentionally delete the local database data too:

```bash
docker compose down -v
```

## Configuration

`server/src/config/env.js` reads environment variables (including `server/.env`, since the server commands run from `server/`) and validates them with Zod at startup:

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | No | `development` (default), `test` or `production` |
| `PORT` | No | Integer 1–65535; defaults to `3000` |
| `DATABASE_URL` | Yes | PostgreSQL URL used by Prisma |
| `CORS_ORIGINS` | No | Comma-separated explicit origin allowlist; empty disables CORS |
| `LOG_LEVEL` | No | Pino level; defaults to `info` |
| `TRUST_PROXY` | No | `true`/`false`/`1`/`0`; set only behind a trusted reverse proxy |
| `ACCESS_TOKEN_SECRET` | Yes | HS256 signing key, **at least 32 characters** |
| `ACCESS_TOKEN_ISSUER` | No | JWT `iss` claim; defaults to `careerpilot-api` |
| `ACCESS_TOKEN_AUDIENCE` | No | JWT `aud` claim; defaults to `careerpilot-client` |
| `ACCESS_TOKEN_TTL_SECONDS` | No | 60–3600; defaults to `900` (15 minutes) |
| `REFRESH_TOKEN_TTL_DAYS` | No | 1–90; defaults to `30` |
| `STORAGE_ROOT` | No | Upload directory; defaults to `./storage` (relative to `server/`) |
| `GITHUB_TOKEN` | No | Optional; raises GitHub's anonymous rate limit, no scopes needed |
| `OLLAMA_BASE_URL` | No | Default `http://127.0.0.1:11434` |
| `OLLAMA_CHAT_MODEL` | No | Local generation model; default `qwen25-coder-3b:latest` |
| `OLLAMA_EMBED_MODEL` | No | Local embedding model; default `nomic-embed-text:v1.5` |
| `OLLAMA_TIMEOUT_MS` | No | 1000–600000; default `120000` |
| `OLLAMA_KEEP_ALIVE` | No | Model residency; default `5m` |
| `OLLAMA_EMBED_BATCH_SIZE` | No | 1–64; default `8` |
| `AI_LOCAL_CONCURRENCY` | No | 1–4; default `1` (4 GB VRAM) |
| `AI_CLOUD_ENABLED` | No | Default `false`; needs `GEMINI_API_KEY` |
| `GEMINI_API_KEY` | No | Required only for cloud generation |
| `GEMINI_MODEL` | No | Default `gemini-2.5-flash` |
| `GEMINI_TIMEOUT_MS` | No | 1000–600000; default `60000` |
| `AI_DEFAULT_PROVIDER` | No | `local` (default), `cloud`, `auto` |
| `AI_FALLBACK_ENABLED` | No | Default `false` |
| `EMBEDDING_DIMENSIONS` | No | 64–4096; default `768`; must match the model |
| `RAG_CHUNK_SIZE` | No | 100–8000 chars; default `1500` |
| `RAG_CHUNK_OVERLAP` | No | 0–2000; default `200` |
| `RAG_TOP_K` | No | 1–20; default `5` |
| `RAG_MIN_SIMILARITY` | No | 0–1; default `0` |
| `RAG_MAX_CONTEXT_CHARS` | No | 1000–100000; default `12000` |
| `DISCOVERY_ENABLED` | No | Default `true`; `false` stops the worker |
| `DISCOVERY_MAX_CONCURRENCY` | No | 1–10; default `2` |
| `DISCOVERY_REQUEST_TIMEOUT_MS` | No | 1000–120000; default `15000` |
| `DISCOVERY_MAX_REDIRECTS` | No | 0–10; default `3` |
| `DISCOVERY_MAX_RESPONSE_BYTES` | No | Default 5 MiB |
| `DISCOVERY_MAX_RETRIES` | No | 0–10; default `3` |
| `DISCOVERY_WORKER_POLL_INTERVAL_MS` | No | 250–60000; default `2000` |
| `DISCOVERY_LEASE_DURATION_MS` | No | 10000–600000; default `60000` |
| `DISCOVERY_DEFAULT_FUNDING_WINDOW_DAYS` | No | 1–365; default `90` |
| `DISCOVERY_USER_AGENT` | No | Sent on every outbound fetch |
| `FUNDING_FEED_URLS` | No | `name=url` pairs, comma separated; empty means no sources |
| `RESUME_MAX_PROJECTS` | No | 1–10; default `5` |
| `LATEX_COMPILER` | No | Path or name of the TeX compiler; default `tectonic` |
| `LATEX_COMPILER_TIMEOUT_MS` | No | 5 s–15 min; default `300000` (cold bundle download) |
| `LATEX_MAX_CONCURRENT_COMPILATIONS` | No | 1–4; default `1` |
| `LATEX_MAX_OUTPUT_BYTES` | No | Default 10 MiB |

Invalid configuration stops the process with exit code 1 and a message naming the failing setting (never echoing the value). CORS is credentialed but only for exact allowlisted origins and never a wildcard. Request logs include the method, path without query string, request ID, and response status only; request bodies, cookies, authorization headers, and query values are not logged. Production error responses contain no stack traces or internal error details.

Generate a signing secret per environment:

```bash
openssl rand -base64 48
```

## Authentication

Phase 2 adds multi-user authentication. Access tokens are short-lived JWTs held in client memory; the refresh token lives only in an HTTP-only cookie.

**Models:** `User` (`id`, unique lowercase `email`, `displayName`, Argon2id `passwordHash`, `role` enum `USER`/`ADMIN`, timestamps, `lastLoginAt`) and `RefreshToken` (`userId`, `familyId`, SHA-256 `tokenHash`, family `expiresAt`, `consumedAt`, `revokedAt`). Deleting a user cascades to their tokens.

### Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/auth/register` | 201; always creates `USER`; returns user + access token; sets refresh cookie |
| POST | `/api/auth/login` | 200; generic `INVALID_CREDENTIALS` on any failure |
| POST | `/api/auth/refresh` | 200; rotates the cookie; `401 INVALID_REFRESH_TOKEN` otherwise |
| POST | `/api/auth/logout` | 200; idempotent; revokes the token family and clears the cookie |
| GET | `/api/users/me` | 200; requires `Authorization: Bearer <access-token>` |

Registration returns `409 EMAIL_ALREADY_REGISTERED` for a duplicate address and `400 VALIDATION_ERROR` with field details for invalid input (password must be 12–128 characters; display name at most 80; email at most 254). `refresh` and `logout` validate the `Origin` header against `CORS_ORIGINS`; an unapproved origin returns `403 ORIGIN_NOT_ALLOWED`.

### Try it

```bash
# Register and keep the refresh cookie in a jar
curl -i -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"displayName":"Alex Example","email":"alex@example.com","password":"a-long-password-12"}' \
  http://localhost:3000/api/auth/register

# Copy data.accessToken from the response, then call the protected route
curl -i -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3000/api/users/me

# Rotate the refresh token; an allowed Origin is required on cookie routes
curl -i -b cookies.txt -c cookies.txt -X POST -H 'Origin: http://localhost:5173' \
  http://localhost:3000/api/auth/refresh

# Log out
curl -i -b cookies.txt -c cookies.txt -X POST -H 'Origin: http://localhost:5173' \
  http://localhost:3000/api/auth/logout
```

### Security behaviour

- **Passwords:** Argon2id at the library's maintained defaults; only the hash is stored, never returned, never logged.
- **Access JWT:** HS256, 15 minutes, claims `sub`, `iss`, `aud`, `iat`, `exp`, `jti`; verification pins the algorithm, issuer and audience. Changing `ACCESS_TOKEN_SECRET` invalidates every outstanding access token.
- **Refresh token:** 32 random bytes, base64url; only its SHA-256 digest is stored. Cookie is `HttpOnly`, `Path=/api/auth`, `SameSite=Lax`, and `Secure` when `NODE_ENV=production`. The cookie lifetime mirrors the family's 30-day absolute expiry; rotation copies that expiry forward so a session can never be extended indefinitely.
- **Rotation and replay:** each refresh atomically consumes the presented token (conditional update) and inserts a successor in the same family. Presenting an already-consumed token revokes the entire family and requires a fresh login. Concurrent refreshes cannot yield two valid successors.
- **Logout caveat:** logout revokes refresh access immediately, but an already-issued access JWT remains valid until it expires (at most 15 minutes) because access tokens are stateless.
- **CORS/CSRF:** credentialed CORS with an exact origin allowlist; cookie routes additionally check `Origin`. In production a missing `Origin` on those routes is rejected. Frontend and API should be served same-site; moving to cross-site cookies (`SameSite=None`) requires `Secure` and a documented deployment review.
- **Rate limits:** login 10 per 15 minutes, registration 5 per hour, refresh 60 per minute, per IP, returning `429 RATE_LIMITED`. Counters are in memory, so they are per-instance; a shared Redis store is required before running more than one API instance.
- **Deferred to later phases:** email verification, password reset, OAuth login, frontend auth UI and account deletion.

## Knowledge base

Every route below requires `Authorization: Bearer <access-token>` and only ever touches the authenticated user's own rows. A record id belonging to another account returns `404`, never `403`, so ids cannot be probed.

| Area | Routes |
| --- | --- |
| Profile (1:1) | `GET /api/profile`, `PUT /api/profile`, `GET /api/profile/completion` |
| Education | `GET/POST /api/education`, `GET/PATCH/DELETE /api/education/:id` |
| Skills | `GET/POST /api/skills`, `GET/PATCH/DELETE /api/skills/:id` |
| Projects | `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` |
| Experience | `GET/POST /api/experience`, `GET/PATCH/DELETE /api/experience/:id` |
| Achievements | `GET/POST /api/achievements`, `GET/PATCH/DELETE /api/achievements/:id` |
| Certifications | `GET/POST /api/certifications`, `GET/PATCH/DELETE /api/certifications/:id` |
| Publications | `GET/POST /api/publications`, `GET/PATCH/DELETE /api/publications/:id` |
| Career preferences (1:1) | `GET /api/preferences`, `PUT /api/preferences` |
| Documents | `GET/POST /api/documents`, `GET /api/documents/:id`, `GET /api/documents/:id/download`, `DELETE /api/documents/:id` |
| GitHub | `GET /api/github/repos?username=`, `POST /api/github/import`, `GET /api/github/imported`, `GET/PATCH/DELETE /api/github/imported/:id` |

Response envelopes match the rest of the API. Collections return `{success:true,data:[...]}`; projects also paginate as `{success:true,items:[...],pagination:{page,pageSize,total,totalPages,hasNextPage}}` with filters `status`, `visibility`, `search`, `page`, `pageSize`. Deletes return `204`.

**Models:** `UserProfile`, `Education`, `Skill`, `Project` (+ `ProjectTechnology`, `ProjectAchievement`, `ProjectContribution`), `Experience`, `Achievement`, `Certification`, `Publication` (+ `PublicationAuthor`), `CareerPreference`, `Document`, `GitHubRepository`. All carry `userId` with `onDelete: Cascade`, so deleting an account removes its entire knowledge base.

**Ownership and safety rules**

- Query scoping lives in one factory (`modules/shared/owned-resource.repository.js`); each module just configures a model.
- Zod strips unknown keys, so `id`, `userId`, timestamps and `isVerified` are never client-settable.
- URLs accept **http/https only** — `javascript:` and `data:` are rejected.
- Cross-field rules (end ≥ start, ongoing records have no end date, compensation needs a currency) apply to merged PATCH payloads, not just to the fields sent.

**Project facts vs generated prose.** Achievements and contributions are stored as the user's own rows. Imported GitHub metadata is stored separately from the user-confirmed `userRole`/`contributions`, so a later AI layer can read facts without being able to overwrite what the user reported.

### Documents

Uploads are `multipart/form-data` with a single `file` field and an optional `kind` (`RESUME`, `PROJECT_DOCUMENTATION`, `CERTIFICATE`, `RESEARCH`, `OTHER`).

- Accepted: **PDF** and **DOCX**, up to **10 MB**. Extension, declared MIME type *and* magic bytes must all agree.
- Stored under `STORAGE_ROOT` (default `server/storage`, git-ignored) with a random UUID filename; the original name is only metadata. Nothing is served statically.
- Text is extracted inline for PDF (`pdfjs-dist`) and DOCX (`mammoth`) and stored in `Document.extractedText`, separate from the file. Failures set `status: FAILED` with a generic reason instead of throwing.
- Downloads stream through the authenticated route with `Content-Disposition: attachment` and `Cache-Control: private, no-store`.
- Storage is behind a provider interface (`StorageProvider`), so an S3-compatible backend can replace `LocalStorageProvider` without changing routes, services or the database.

Extraction produces raw text only. It does **not** write anything into structured profile records — Phase 3 has no AI parsing, and keeping extracted text separate is what allows a later review-and-approve workflow.

### GitHub import

Public repositories only, via the public REST API; no user tokens or OAuth scopes are involved.

- `GET /api/github/repos?username=` lists public repositories, each flagged `verified: false`.
- `POST /api/github/import` accepts `owner/repo` or a `github.com` URL and stores languages, topics, stars, forks and README.
- Responses are cached in memory for 10 minutes; every request times out after 8 s.
- Rate limits from GitHub surface as `429 GITHUB_RATE_LIMITED`; outages as `502 GITHUB_UNAVAILABLE`. An optional `GITHUB_TOKEN` raises the anonymous limit but is never required.
- Repository facts alone are not treated as evidence of the user's contribution. The user confirms role and contributions via `PATCH /api/github/imported/:id`.

### Profile completion

`GET /api/profile/completion` returns a deterministic, weighted score and the section breakdown:

| Section | Weight | Complete when |
| --- | --- | --- |
| Personal Information | 20 | headline and location set |
| Education | 10 | ≥ 1 record |
| Skills | 15 | ≥ 3 skills |
| Projects | 20 | ≥ 1 project |
| Experience | 15 | ≥ 1 record |
| Career Preferences | 10 | ≥ 1 desired role and ≥ 1 preferred technology |
| Resume | 10 | ≥ 1 document of kind `RESUME` |

Weights live in `server/src/utils/profile-completion.js`. No LLM is involved.

### Try it

```bash
# With $ACCESS_TOKEN from the login response
curl -i -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3000/api/profile/completion

curl -i -X POST http://localhost:3000/api/education \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"institution":"IIT Delhi","degree":"B.Tech","startDate":"2020-08-01"}'

curl -i -X POST http://localhost:3000/api/documents \
  -H "Authorization: Bearer $ACCESS_TOKEN" -F 'kind=RESUME' -F 'file=@resume.pdf'
```

## AI gateway and retrieval (RAG)

Phase 4 adds a provider-neutral AI layer and a user-scoped retrieval index. Nothing else in the backend imports Ollama or Gemini directly.

```
Express route → AI service → provider selector → provider adapter
                    ↑                                  ↓
            AIUserSettings (consent)        Ollama (local) / Gemini (cloud)
```

### Providers

| Concern | Interface | Implementations |
| --- | --- | --- |
| Text generation | `GenerationProvider` (`generateText`, `generateStructured`, `health`) | `OllamaGenerationProvider`, `GeminiGenerationProvider` |
| Embeddings | `EmbeddingProvider` (`embedDocuments`, `embedQuery`, `getDimensions`) | `OllamaEmbeddingProvider` |

Generation and embeddings are separate interfaces on purpose: a provider can implement one without the other. Every adapter translates its failures into the same `AIError` codes (`AI_PROVIDER_UNAVAILABLE`, `AI_TIMEOUT`, `AI_MODEL_NOT_FOUND`, `AI_RATE_LIMITED`, `AI_EMBEDDING_*`), so routes return one consistent envelope.

**The API starts without any AI provider.** If Ollama is not running, AI endpoints return `503` with a specific code and every other endpoint is unaffected.

### Local setup (Ollama)

Your installed chat models are used directly; the only additional model needed is an embedding model.

```bash
# One-time: an embedding model is required for retrieval (768 dimensions).
ollama pull nomic-embed-text:v1.5
```

If your Ollama daemon was started without embedding support it returns
`501 This server does not support embeddings`. Restart it with embeddings enabled, for example:

```bash
OLLAMA_EMBEDDINGS=1 ollama serve
```

Point the API at any chat model you have:

```dotenv
OLLAMA_CHAT_MODEL=qwen25-coder-3b:latest
OLLAMA_EMBED_MODEL=nomic-embed-text:v1.5
```

Verify the daemon:

```bash
curl -s http://127.0.0.1:11434/api/tags
curl -s http://127.0.0.1:11434/api/embed \
  -H 'Content-Type: application/json' \
  -d '{"model":"nomic-embed-text:v1.5","input":"computer vision with PyTorch"}'
```

The response must contain a 768-element `embeddings[0]` array. A different length means `EMBEDDING_DIMENSIONS` and the model disagree, and indexing will refuse to run.

**Hardware note.** `AI_LOCAL_CONCURRENCY` defaults to **1** and embeddings are batched at 8 by default: a 4 GB GPU holds one 3–4B model at a time, so parallel generation adds latency and memory pressure without throughput.

### Cloud provider (Gemini)

Cloud generation is disabled by default and requires **two** independent switches:

1. The operator sets `AI_CLOUD_ENABLED=true` and `GEMINI_API_KEY`.
2. Each user opts in via `PATCH /api/ai/settings` with `allowCloudProcessing: true`.

A fallback to cloud additionally requires `allowCloudFallback`. Without the user's consent the gateway never constructs a cloud request, so private knowledge-base content cannot leave the machine silently. API keys are read from the environment only and never stored in the database.

### Endpoints

All require `Authorization: Bearer <access-token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/ai/settings` | The caller's provider preference and consent flags |
| PATCH | `/api/ai/settings` | Update preference/consent (validated, own account only) |
| GET | `/api/ai/providers/status` | Provider names, availability and capabilities (never keys) |
| POST | `/api/knowledge/index` | Rebuild the caller's index from their knowledge base |
| GET | `/api/knowledge/status` | `IDLE` / `INDEXING` / `READY` / `FAILED`, chunk counts, staleness |
| POST | `/api/knowledge/search` | Semantic search: `{ "query": "...", "topK": 5 }` |
| POST | `/api/knowledge/ask` | Grounded answer with citations: `{ "question": "..." }` |

`ask` returns:

```json
{
  "answer": "Your strongest relevant project is MedicalPatchNet [S1].",
  "citations": [{ "sourceType": "PROJECT", "sourceId": "…", "title": "MedicalPatchNet", "verified": true }],
  "insufficientContext": false,
  "sourcesConsulted": 3,
  "provider": "ollama"
}
```

### Indexing

Sources: profile, education, skills, projects, experience, achievements, certifications, publications, preferences, `PROCESSED` documents and imported GitHub repositories. Phone numbers, credentials, tokens, storage keys and filesystem paths are never indexed.

- Chunking is character-based with sentence-aware boundaries (`RAG_CHUNK_SIZE`, `RAG_CHUNK_OVERLAP`).
- Each chunk stores a SHA-256 `contentHash`; re-running with unchanged content performs **no writes**.
- A rebuild writes nothing until every embedding succeeds, so **a failed run leaves the previous index searchable**.
- Concurrent runs for one user are refused (`409`).
- `Document` text is indexed only when extraction `status` is `PROCESSED`, and citations from it are marked `verified: false`.

### Retrieval and answering

`KnowledgeChunk` stores a `vector(768)` column created by a hand-written migration (Prisma has no native pgvector type) with an HNSW cosine index. All vector queries are parameterised raw SQL in `modules/rag/retrieval/vector.repository.js`, and **the `userId` filter is part of the SQL** — chunks are never fetched and then filtered in JavaScript.

Answering: retrieve → label sources `S1..Sn` → generate with a prompt that forbids invention and marks documents as untrusted data → validate with Zod → map `S1..Sn` back to real records. A label the model invents maps to nothing; an answer with no valid citation is reported as unsupported. When retrieval finds nothing, the API says so instead of asking the model.

### Try it

```bash
curl -i -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3000/api/ai/providers/status
curl -i -X POST -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3000/api/knowledge/index
curl -i -X POST -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"question":"Which of my projects suit a computer vision internship?"}' \
  http://localhost:3000/api/knowledge/ask
```

## Discovery engine (startups and jobs)

Phase 5 adds a source-driven discovery engine. It **collects** opportunities; it does not score or personalise them (Phase 6).

```
POST /api/discovery/runs  →  DiscoveryRun (QUEUED)
                                     ↓  claimed with FOR UPDATE SKIP LOCKED
                              npm run worker
                                     ↓
        funding RSS ────────────────┤
        ATS boards (GH/Lever/Ashby) ─┤→ Startup → FundingEvent + Evidence, Job
                                     ↓
                    GET /api/startups · /api/jobs · /api/funding
```

### Running it

The API queues a run and returns immediately; a separate worker process does the network work.

```bash
# terminal 1
cd server && npm run worker

# terminal 2 — queue a run
curl -X POST http://localhost:3000/api/discovery/runs \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"fundingWindowDays": 30, "locations": ["India"], "syncJobs": true}'

# poll it
curl -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3000/api/discovery/runs
```

`npm run worker -- --once` drains the queue and exits, which is useful for a cron-style run on a small machine.

### Funding feeds

Configured with `FUNDING_FEED_URLS` as `name=url` pairs. Feeds are read with a **dependency-free** RSS/Atom parser; no feed is assumed to exist. Each item is stored as a `SourceItem` before any extraction, keyed by a hash of its canonical URL so re-runs never duplicate an article.

Extraction is **deterministic pattern matching**, not inference. Company, round, amount, currency and investors are each matched from the article text or left null; the model is never asked to guess. The article date is stored as a **proxy** for the funding date with `dateIsProxy: true`, because an announcement date and a publication date are not the same thing.

**Verification status** is deliberately conservative:

| Status | Meaning |
| --- | --- |
| `PENDING` | One article; not independently confirmed |
| `VERIFIED` | Two or more independent sources report the same round |
| `NEEDS_REVIEW` | Funding-looking item whose company could not be identified |
| `REJECTED` | Set by a reviewer |

Every event links to `FundingEvidence` rows holding the excerpt and source URL, so any figure can be traced back to its article. No AI provider is required for ingestion; if one is unavailable, nothing is lost, because items are stored first.

### ATS integrations

| Provider | Endpoint | Notes |
| --- | --- | --- |
| Greenhouse | `/v1/boards/{token}/jobs?content=true` | global and EU hosts |
| Lever | `/v0/postings/{site}?mode=json` | global and EU hosts, `skip`/`limit` paging |
| Ashby | `/posting-api/job-board/{board}` | only `isListed` postings are kept |

All three map into one normalized job shape validated by Zod. Two field quirks were handled deliberately after checking live payloads:

- **Ashby's `isRemote` is not the work mode.** On a live board it is true for ~92% of postings including hybrid and on-site roles, because it means "remote eligible". `workplaceType` is authoritative.
- **Greenhouse dates and content** arrive as `first_published` and HTML-escaped `content`; both are normalized.

### Job freshness

A job is `OPEN` only because it was **just seen in a successful, complete fetch**.

| Situation | Effect |
| --- | --- |
| Fetch fails, times out or is rate limited | Status untouched — nothing is closed |
| Response is incomplete (fewer jobs than the provider reports) | Missing count not incremented |
| Job absent from N complete syncs | `STALE`, then `CLOSED` after more |
| Job reappears | Back to `OPEN`, counter reset |

`GET /api/jobs` returns only `OPEN` jobs by default and always includes `lastVerifiedAt`, so a client can show how fresh a listing is. A stale job is never described as confirmed open.

### Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/discovery/runs` | Queue a run (202; reuses an active run with 200) |
| GET | `/api/discovery/runs` | List the caller's runs |
| GET | `/api/discovery/runs/:id` | Run status and counters |
| POST | `/api/discovery/runs/:id/cancel` | Cooperative cancel |
| GET | `/api/discovery/sources` | Configured feeds and health |
| GET | `/api/discovery/source-status` | Health summary |
| POST | `/api/discovery/startups` | Add a startup manually (**ADMIN**) |
| GET | `/api/startups` | Search; filters: `industry`, `location`, `fundingStage`, `fundedSince`, `verificationStatus` |
| GET | `/api/startups/:id` · `/funding` · `/jobs` | Detail with funding and jobs |
| GET | `/api/jobs` | Filters: `search`, `company`, `location`, `employmentType`, `workMode`, `status`, `atsProvider`, `publishedSince` |
| GET | `/api/jobs/:id` · `/saved` | Detail; the caller's saved jobs |
| POST / PATCH / DELETE | `/api/jobs/:id/save` | Save, annotate, remove |
| GET | `/api/funding` · `/api/funding/:id` | Funding events with evidence |

Runs and saved jobs are private per user; startups, jobs and funding are shared public records with no user data attached.

### Security

- **SSRF protection** on every outbound fetch: only http/https, credentials in URLs rejected, loopback/private/link-local/metadata addresses blocked, DNS resolution checked against **every** returned address (so a name pointing at both a public and a private IP is refused), redirects re-validated per hop and capped, response size and timeouts bounded.
- IPv4-mapped IPv6 forms (`::ffff:127.0.0.1`, Node's canonical `::ffff:7f00:1`) and bracketed IPv6 literals are unwrapped before checking.
- Stored job HTML is sanitized (scripts, iframes, event handlers and `javascript:` URLs removed); the text version is stored separately.
- Discovery runs and saves require authentication; manual startup entry requires `ADMIN`. All SQL is parameterised.

### Known limitations

- Only public sources with documented APIs are used. This does **not** discover "all" startups or jobs, and deliberately avoids LinkedIn, authenticated sources, and anything requiring CAPTCHA bypass.
- No generic career-page scraper yet: jobs are collected from Greenhouse, Lever and Ashby boards. Companies on other ATS platforms will need an adapter.
- Startup enrichment (finding a careers URL from a company homepage) is not automated in this phase; a startup gets a board only when one is known or set manually.
- The frontend is deferred; the API is complete and tested.
- Funding extraction is pattern-based. Real headlines with unusual phrasing land in `NEEDS_REVIEW` rather than being guessed at.
- Cross-instance exclusion relies on `FOR UPDATE SKIP LOCKED`; there is no Redis, by design for this phase.

## Job matching engine

Phase 6 scores discovered jobs against a user's knowledge base. The **numerical score is produced only by deterministic application code**; an LLM may add prose, never the number.

```
POST /api/matching/runs  →  MatchingRun (QUEUED)
                                  ↓  claimed with FOR UPDATE SKIP LOCKED
                           npm run worker -- --only=matching
                                  ↓
      candidate jobs → cached requirement profile → deterministic score
                     → eligibility → optional retrieval → top-N explanations
                                  ↓
                         JobMatch (+ breakdown, citations)
```

### The score

Six weighted components, configured once in `matching/scoring/scoring.config.js`:

| Component | Weight |
| --- | --- |
| Required skill coverage | 35% |
| Preferred skill coverage | 10% |
| Relevant project evidence | 20% |
| Relevant experience | 15% |
| Education alignment | 10% |
| Career preference alignment | 10% |

Each component scores 0–1. The final score is the weighted mean **across applicable components only**, scaled to 0–100:

```
S = ( Σ wᵢsᵢ ) / ( Σ wᵢ over applicable i ) × 100
```

A component that cannot be evaluated (no preferred skills listed, no education requirement, no preferences) is excluded and its weight redistributed. It is never counted as zero — otherwise a job that simply does not mention a preference would unfairly cap the score at 90.

**Worked example.** A job requires Python, PyTorch, Computer Vision, CNN architectures and medical imaging. The user has Python and PyTorch as declared skills, plus a project that uses PyTorch and mentions medical imaging:

- required skills = (1.0 + 1.0 + 0 + 0 + 0.7) / 5 = **0.54**
- projects = one relevant project at 0.6 relevance, divided by max(3, 1) = **0.20**
- experience, education and preferences absent → excluded
- applicable weights = 0.35 + 0.20 = **0.55**
- score = (0.35 × 0.54 + 0.20 × 0.20) / 0.55 = 0.416 → **42 / 100**, band `WEAK`

These figures are what the implementation returns for this scenario, checked directly against `scoreJob` rather than derived by hand.

Confidence is computed separately and describes how much information the score rests on — a 47 from a detailed profile and a full job description is `HIGH`; a 47 from two skills and a one-line description is `LOW`. **A match score is profile-to-job alignment. It is not the probability of an interview or an offer.**

If nothing in the profile addresses any requested requirement, the result is `dataSufficient: false` rather than `0` — "we cannot judge" is not "you match poorly".

### Evidence and wording

Skills are matched through a **curated alias table** (Kubernetes=k8s, PyTorch=torch) with exact normalised comparison. There is **no fuzzy matching**: Python ≠ Java, React ≠ React Native, TensorFlow ≠ PyTorch. Each match records evidence strength:

| Evidence | Strength |
| --- | --- |
| Declared skill | 1.00 |
| Experience technology / certification | 0.90 |
| Project technology | 0.85 |
| Experience responsibility / project contribution | 0.80 |
| Publication / confirmed GitHub language | 0.75 |
| Domain concept inferred from project prose | ≤0.70 |
| Unconfirmed imported repository data | 0 (not evidence) |

Missing skills are reported as **`NOT_EVIDENCED_IN_PROFILE`**, never "you do not have this skill": the system knows what the profile says, not what the person can do.

### Eligibility

Evaluated separately from the score, with four outcomes — `ELIGIBLE`, `POTENTIAL_ISSUE`, `NOT_ELIGIBLE`, `UNKNOWN` — and an explicit evidence line for each check. A missing education record is `UNKNOWN`, not `NOT_ELIGIBLE`. Soft preference mismatches never disqualify. Visa status, work authorisation and citizenship are **never** inferred.

### Requirement extraction

Deterministic first: headings ("Requirements" vs "Preferred") decide importance, each skill keeps the line it came from, and **every excerpt is checked against the source text** — a fabricated requirement is dropped. Results are cached by description hash and parser version, so an unchanged job is never re-processed. AI extraction is optional and only supplements thin descriptions.

### Retrieval

`retrievalMode` is always reported: `SEMANTIC` when Phase 4 vector search actually ran, `STRUCTURED_FALLBACK` when it did not. Matching works fully without embeddings — this machine has no embedding model installed, so structured fallback is the normal path here.

### Explanations

The model receives the computed score and is told not to change it; any other number it writes is rewritten to the real one, citations it invents are dropped, and sentences claiming a project the user does not have are removed. If the provider fails, a deterministic explanation built from the breakdown is used instead. **The score never depends on AI success.**

### Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/matching/runs` | Queue a run (202; reuses an active run with 200) |
| GET | `/api/matching/runs` · `/runs/:id` | List / read runs |
| POST | `/api/matching/runs/:id/cancel` | Cooperative cancel |
| GET | `/api/matches` | Ranked results; filters: `minScore`, `band`, `eligibility`, `employmentType`, `location`, `startupId`, `feedback`; `sort=score\|publishedAt` |
| GET | `/api/matches/:id` | One result with breakdown and citations |
| PATCH | `/api/matches/:id/feedback` | `INTERESTED` / `DISMISSED` / `VIEWED` |

Closed jobs are never matched; `STALE` only with `includeStale: true`. Every result carries the job's `status` and `lastVerifiedAt`. Feedback is stored and **never** re-scores.

### Try it

```bash
curl -X POST http://localhost:3000/api/matching/runs \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"filters":{"employmentTypes":["INTERNSHIP"]},"options":{"maxJobs":25,"maxExplanations":3}}'

npm run worker -- --only=matching        # in another terminal

curl -H "Authorization: Bearer $ACCESS_TOKEN" 'http://localhost:3000/api/matches?minScore=40'
```

### Known limitations

- Requirement extraction is pattern-based; unusual phrasing lands as fewer requirements, lowering confidence rather than inventing detail.
- Education alignment compares degree level and field text; it does not model equivalent qualifications.
- Semantic retrieval is unverified end-to-end on this machine (no embedding model), so matching has only been exercised through structured fallback.
- Gemini explanations were never called with a real key; the Ollama path was verified live.

## Resume generation (LaTeX)

Phase 7 turns a user's knowledge base and a chosen job into a reviewed, approved LaTeX PDF. The AI writes **structured JSON only** — it never emits LaTeX.

```
POST /api/resumes/generate  →  ResumeGeneration (DRAFT)
                                     ↓  claimed by the worker
              context → project/skill selection → AI JSON → evidence check
                                     ↓
                              CONTENT_REVIEW  ← user edits here
                                     ↓  approve
                                  APPROVED
                                     ↓  compile (Tectonic)
                    ResumeVersion (immutable .tex + .pdf)
```

### Why the split matters

A model that can write LaTeX can write `\input` or `\write18`. Instead it returns a small JSON object of bullets and categories, which is validated, checked against the user's records, rendered by a controlled renderer and compiled with shell escape disabled. **Every factual field — institution, employer, dates, technologies — is copied from the database, not from the model.**

### Evidence validation

A schema-valid answer proves the shape, not the truth. Every claim is checked:

| Check | Example caught |
| --- | --- |
| Project/experience id belongs to the user | a project id from someone else |
| Numeric claim appears in a record | "improved accuracy by 92%" |
| Organisation named exists in the records | "led a team at Google DeepMind" |
| Skill was declared by the user | a job keyword added as a skill |

Anything that fails is removed and reported to the reviewer. A failed summary falls back to the user's own headline rather than publishing an unsupported figure.

### Project selection

Deterministic, from structured records — not vector similarity. Weighted by required technology overlap, domain relevance, preferred technologies and completion. A curated relation map lets a healthcare-ML project count for a "medical imaging" role without sharing a word. Users can pin, exclude and order projects; pinned projects always appear first.

### Templates

A built-in **ATS Minimal** template ships with the server and is seeded on startup (single column, no graphics, plain headings). Users can create, duplicate, edit and delete their own templates; built-ins are read-only.

Placeholders: `{{NAME}} {{EMAIL}} {{PHONE}} {{LOCATION}} {{LINKEDIN}} {{GITHUB}} {{WEBSITE}} {{PORTFOLIO}} {{CONTACT_LINE}} {{LINK_LINE}} {{SUMMARY}} {{EDUCATION_SECTION}} {{SKILLS_SECTION}} {{PROJECTS_SECTION}} {{EXPERIENCE_SECTION}} {{CERTIFICATIONS_SECTION}} {{PUBLICATIONS_SECTION}} {{ACHIEVEMENTS_SECTION}}`.

Example custom template:

```latex
\documentclass[10pt]{article}
\begin{document}
{\LARGE \textbf{{{NAME}}}}\\
{{CONTACT_LINE}}
\section*{Summary}
{{SUMMARY}}
\section*{Projects}
{{PROJECTS_SECTION}}
\section*{Education}
{{EDUCATION_SECTION}}
\end{document}
```

Unknown placeholders, duplicated section placeholders and dangerous commands (`\input`, `\include`, `\write18`, `\openout`) are rejected when the template is saved.

**Importing an existing résumé** works with a `.tex` file or a `.zip` of the `.tex` plus allowed assets (`.cls .sty .bib .png .jpg .pdf`). The archive is parsed in memory with the central directory read directly: absolute paths, `..` traversal, control characters, encrypted entries, unsupported extensions and over-limit sizes are all rejected. Symlinks are not followed.

### LaTeX escaping

`& % $ # _ { } ~ ^ \` are escaped, and unicode punctuation is normalised (`—`→`---`, `…`→`\ldots{}`) *after* escaping so the replacement commands are not themselves escaped. URLs are restricted to http/https and rendered through `\href` with a URL-safe escape; an unsafe link becomes plain text.

### Compilation

Tectonic, spawned with an argument array (never a shell), in a fresh temporary directory per compile, with a minimal environment — no `DATABASE_URL`, no API keys — `--untrusted`, a wall-clock limit, an output-size limit and a concurrency gate of 1. The workspace is always removed. The PDF is validated (signature, `%%EOF`, real page count from inflated object streams) before it is stored.

**Install Tectonic** (no sudo needed):

```bash
mkdir -p ~/.local/bin && cd /tmp \
  && curl -sLO https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%400.17.0/tectonic-0.17.0-x86_64-unknown-linux-musl.tar.gz \
  && tar xzf tectonic-0.17.0-x86_64-unknown-linux-musl.tar.gz \
  && mv tectonic ~/.local/bin/ && tectonic --version
```

Then set `LATEX_COMPILER=/home/<you>/.local/bin/tectonic` (or put it on `PATH`). The API starts without it; only compile endpoints return `503 COMPILER_UNAVAILABLE`.

### Versioning

Every compile creates a new `ResumeVersion` row with its own `.tex` and `.pdf`; nothing is overwritten. Editing approved content returns the generation to `CONTENT_REVIEW`, and edits are stored separately from the AI draft so a regeneration cannot silently discard them.

### Quality report

Validity, formatting and content checks plus a **keyword coverage** figure computed from the job's required skills. It is labelled `keyword_coverage`, never an "ATS score": no such score can be computed from a PDF, and claiming one would be fabricated precision.

### Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/api/resume-templates` | List (built-in + own) / create |
| GET/PATCH/DELETE | `/api/resume-templates/:id` | Read / rename (own only) / delete (own only) |
| POST | `/api/resume-templates/import` | Upload `.tex` or `.zip` |
| POST | `/api/resume-templates/:id/duplicate` | Editable copy |
| POST | `/api/resumes/generate` | Queue a generation (202) |
| GET | `/api/resumes/generations` · `/:id` | List / read |
| GET/PATCH | `/api/resumes/generations/:id/content` | Read / edit the draft |
| POST | `/api/resumes/generations/:id/approve` | Approve for compilation |
| POST | `/api/resumes/generations/:id/regenerate` | New AI draft, edits preserved |
| POST | `/api/resumes/generations/:id/compile` | Render + compile (rate-limited) |
| GET | `/api/resumes/compiler-status` | Whether a compiler is installed |
| GET | `/api/resumes/:id/versions` | Version history |
| GET | `/api/resumes/versions/:id/download` · `/latex` | PDF / `.tex` download |

### Try it

```bash
curl -X POST http://localhost:3000/api/resumes/generate \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"jobId":"<uuid>","templateId":"<uuid>","options":{"maxProjects":3}}'

npm run worker -- --only=resumes        # generates the content

curl -X POST http://localhost:3000/api/resumes/generations/<id>/approve -H "Authorization: Bearer $ACCESS_TOKEN"
curl -X POST http://localhost:3000/api/resumes/generations/<id>/compile -H "Authorization: Bearer $ACCESS_TOKEN"
```

### Known limitations

- The AI writes bullets and a summary; everything else is assembled deterministically. A provider failure leaves the generation `FAILED` rather than inventing content.
- Numeric-claim checking is lexical: a figure must appear in a record, so a legitimately reworded metric is rejected and must be re-added by the user. This errs toward safety.
- One built-in template. Custom templates use a fixed placeholder set rather than arbitrary LaTeX macro support.
- PDF text is not extracted back to verify section rendering; page count and file validity are checked.
- No React résumé editor in this phase; the API is complete for it.

## Troubleshooting

- **Database connection refused:** Check `docker compose ps` and `docker compose logs db`; wait for its health check before migration or API readiness.
- **Port 5432 already in use:** Set `POSTGRES_PORT` in `server/.env` (for example `5433`) and update the host port in `DATABASE_URL` to match. Restart Compose after changing the port.
- **API port already in use:** Change `PORT` in `server/.env` and use the new port in curl URLs.
- **Prisma client or schema out of date:** Run `npm run prisma:generate` after installing dependencies or changing the schema.
- **pgvector extension error:** Confirm that the `pgvector/pgvector:pg17` image is running and re-run `npm run db:deploy`.
- **Node engine mismatch:** Run `nvm use` from the project root and confirm `node --version` reports v24.23.0.

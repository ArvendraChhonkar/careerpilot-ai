# CareerPilot AI — Development Plan

## 1. Delivery Strategy

Build CareerPilot AI as a **modular monolith** with clearly separated domain modules and provider adapters. Start with a reliable backend foundation, then deliver one end-to-end user workflow at a time.

Do not begin with microservices or a large multi-agent framework. For an initial 3 users and a likely ceiling of 10–15 users, a single Express API, PostgreSQL database and later a separate background worker process are sufficient.

## 2. Architecture at a Glance

```text
React + Vite Client
        |
        v
Node.js + Express API
        |
        +---------------------+
        |                     |
        v                     v
Domain Modules          Provider Adapters
(auth, profile,         (LLM, embeddings,
 jobs, resumes,          email, discovery,
 applications)           file storage)
        |                     |
        +----------+----------+
                   |
                   v
             PostgreSQL
              + pgvector
                   |
          Redis + BullMQ later
           (background tasks)
```

### Architectural rules

1. Domain modules own business logic; controllers should remain thin.
2. Repositories encapsulate database access where useful.
3. External services are accessed through adapters/interfaces.
4. The application must boot without AI credentials or a local model.
5. Private data and vector retrieval are always user-scoped.
6. AI output is untrusted input and must be schema-validated.
7. External facts retain sources and timestamps.
8. Email sending requires explicit user approval.

## 3. Suggested Repository Layout

```text
careerpilot-ai/
├── client/                         # React + Vite (later phase)
├── server/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   └── src/
│       ├── config/
│       ├── middleware/
│       ├── modules/
│       │   ├── auth/
│       │   ├── users/
│       │   ├── knowledge/
│       │   ├── ai/
│       │   ├── startups/
│       │   ├── funding/
│       │   ├── jobs/
│       │   ├── matching/
│       │   ├── contacts/
│       │   ├── resumes/
│       │   ├── emails/
│       │   └── applications/
│       ├── providers/
│       │   ├── llm/
│       │   ├── embeddings/
│       │   ├── email/
│       │   ├── discovery/
│       │   └── storage/
│       ├── jobs/                   # worker definitions (later)
│       ├── utils/
│       ├── app.js
│       └── server.js
├── docker-compose.yml
├── .env.example
├── .gitignore
└── README.md
```

Create modules as they are needed; do not create many empty files just to match the final tree.

## 4. Phased Implementation

### Phase 1 — Backend and Infrastructure Foundation

**Objective:** A clean, testable Express API with PostgreSQL/pgvector and reproducible local development.

**Build:**
- Monorepo root and `server/` package.
- Express application using JavaScript ES Modules.
- Environment configuration and validation.
- Docker Compose PostgreSQL image with pgvector support.
- Prisma setup and first migration.
- Pino structured logging.
- Zod validation pattern.
- Helmet, explicit CORS configuration and request-size limits.
- Centralized 404 and error handling.
- `GET /api/health` and `GET /api/ready` endpoints.
- Graceful shutdown.
- Tests and setup documentation.

**Not in Phase 1:** user authentication, frontend implementation, AI, RAG, scraping, job discovery, LaTeX, Gmail or Redis/BullMQ workers.

**Exit criteria:** A new developer can follow the README, start the database, migrate it, run the API and pass the automated tests. Readiness must fail clearly if PostgreSQL is unavailable.

### Phase 2 — Authentication and Multi-User Isolation

**Objective:** Secure user accounts and data boundaries.

**Build:** registration/login/logout, Argon2id, session/refresh-token lifecycle, authentication middleware, ownership checks, rate limits and tests proving cross-user access is denied.

**Exit criteria:** Two test users cannot read or mutate each other's private records.

### Phase 3 — Profile and Knowledge Base

**Objective:** Create the trusted source of candidate information.

**Build:** profile, education, skills, experience, projects, achievements, preferences, document upload and extraction review. Add provenance and approval state to imported/extracted facts.

**Exit criteria:** A user can maintain a complete profile and review imported facts before they are treated as trusted.

### Phase 4 — AI Gateway and RAG

**Objective:** Add local/cloud AI without coupling the rest of the app to a model vendor.

**Build:** provider-neutral text generation, Ollama adapter, cloud adapter, provider routing, structured output validation, separate embedding adapter, chunking, pgvector retrieval and user-scoped retrieval tests.

**Exit criteria:** The same supported task can run through local or cloud configuration; the backend remains usable when AI is unavailable.

### Phase 5 — Company, Funding and Job Discovery

**Objective:** Find companies and real opportunities with source traceability.

**Build:** source adapter interface, initial funding feed/API, company normalization, official career-page/ATS discovery, job extraction, deduplication, source URLs and freshness checks. Start with a small number of high-quality sources.

**Exit criteria:** The system can store a company, a sourced funding event and a sourced job, and can distinguish open, stale, closed and unknown job status.

### Phase 6 — Job Matching

**Objective:** Rank jobs against each user's approved knowledge base.

**Build:** requirement extraction, skill normalization, project retrieval, deterministic scoring, score breakdown, gap analysis and save/dismiss actions.

**Exit criteria:** A user can understand why a job was recommended and which profile facts support the recommendation.

### Phase 7 — Resume Studio

**Objective:** Generate truthful job-specific LaTeX/PDF resumes.

**Build:** controlled templates, structured resume schema, fact retrieval, content validation, renderer, LaTeX escaping, Tectonic compilation, versioning and preview/download.

**Exit criteria:** A user can review and compile a tailored resume without fabricated details or direct unrestricted LLM control of the LaTeX source.

### Phase 8 — Contacts, Email and Application Tracking

**Objective:** Prepare, approve, send and track applications.

**Build:** public contact discovery, multi-level email checks, Gmail OAuth, email drafting, editable preview, explicit send approval, send history, application records and status tracking.

**Exit criteria:** A user can connect a mailbox, approve and send one contextual email, and see its send record associated with the relevant application.

### Phase 9 — Background Work and Deployment Hardening

This is a hardening phase that can overlap with later feature development.

**Build:** Redis + BullMQ, separate worker process, task progress, retry/idempotency rules, operational monitoring, backups, deployment, storage configuration and security review.

**Exit criteria:** Long-running tasks do not block API requests, retries do not duplicate external actions and the system can be restored from documented backups.

## 5. Recommended Implementation Order Within Each Feature

For each feature, follow this order:

1. Define the use case and acceptance criteria.
2. Design the database schema and migration.
3. Define validation schemas.
4. Implement service/business logic.
5. Add repository/database operations.
6. Add controller and routes.
7. Add unit and integration tests.
8. Document endpoints and local test steps.
9. Only then connect the frontend or the next module.

## 6. Development Environment Strategy

The development laptop has 8 GB RAM and 4 GB VRAM. Keep the default local setup lightweight:

- Run PostgreSQL in Docker.
- Run the Node.js API directly on the host during development.
- Do not start Redis until background queues are needed; make it an optional Compose service/profile initially if included.
- Do not run multiple local LLM requests concurrently.
- Keep local AI optional and stop it when not required.
- Use a small quantized model and short context for initial experiments; measure actual memory use.
- Use cloud inference selectively for heavier reasoning, but keep the provider adapter replaceable.

## 7. Definition of Done for Every Phase

A phase is complete only when:

- Its acceptance criteria are met.
- The code is committed in a working state.
- Tests cover critical paths and expected failures.
- `.env.example` and documentation are updated.
- No secrets or personal data are committed.
- Error handling and ownership rules are addressed where applicable.
- The previous phase still works.
- Any deferred limitations are documented explicitly.

## 8. Project Management Notes

- Keep `checklist_features.md` as the source of truth for feature completion.
- Update this plan when scope or implementation order changes.
- Prefer small pull requests/commits with one coherent feature.
- Do not add a library or external service without a concrete requirement.
- Keep vendor-specific code inside provider adapters.
- Treat free-tier quotas as variable; the software must remain portable if a provider changes its free plan.

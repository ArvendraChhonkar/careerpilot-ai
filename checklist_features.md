# CareerPilot AI — Feature Checklist

Use this file as the project-wide delivery checklist. Mark an item `[x]` only when the feature is implemented and tested; planning or partially working code does not count as completion.

## 0. Project Foundation

- [ ] Monorepo structure (`client/` and `server/`) created
- [ ] Root README with setup and development commands
- [ ] `.gitignore` excludes secrets, local databases, generated PDFs and private uploads
- [ ] `.env.example` documents every required variable without real credentials
- [ ] Node.js active LTS version documented and pinned for the repository
- [ ] JavaScript ES Modules configured consistently
- [ ] Code formatting/linting configured
- [ ] Basic CI workflow runs lint and tests

## 1. Backend Foundation — Phase 1

- [ ] Express application boots successfully
- [ ] Configuration is loaded and validated at startup
- [ ] Environment-specific settings are separated
- [ ] PostgreSQL runs locally through Docker Compose
- [ ] PostgreSQL image includes pgvector support
- [ ] Prisma is configured and can connect to the database
- [ ] Initial migration is committed and reproducible
- [ ] Database connection is checked during readiness checks
- [ ] `GET /api/health` reports process health
- [ ] `GET /api/ready` reports dependency readiness
- [ ] Centralized 404 handling exists
- [ ] Centralized error middleware exists
- [ ] Request validation pattern using Zod exists
- [ ] Structured logging using Pino exists
- [ ] CORS policy is explicit and environment-driven
- [ ] Helmet/security headers are configured
- [ ] Request body size limits are configured
- [ ] Graceful shutdown closes the HTTP server and database connection
- [ ] Unit/integration tests cover health, readiness and errors
- [ ] No secrets are committed
- [ ] Setup and test commands are documented

## 2. Authentication and User Isolation — Phase 2

- [ ] User registration
- [ ] Login and logout
- [ ] Argon2id password hashing
- [ ] Session or access/refresh-token strategy implemented
- [ ] Refresh rotation and revocation
- [ ] HTTP-only secure cookie configuration for deployed environments
- [ ] CSRF protections for cookie-authenticated mutations
- [ ] Authentication middleware
- [ ] Authorization/ownership middleware or service-level checks
- [ ] Rate limiting for authentication endpoints
- [ ] Password and account validation
- [ ] Tests prove one user cannot access another user's records

## 3. User Profile and Knowledge Base — Phase 3

- [x] Personal profile CRUD
- [x] Education CRUD
- [x] Skills CRUD and categorization
- [x] Experience CRUD
- [x] Projects CRUD
- [x] Achievements and certifications CRUD
- [x] Career preferences CRUD
- [x] Public links (GitHub, portfolio, LinkedIn, etc.)
- [x] Resume/document upload with file type and size checks
- [x] Document text extraction
- [ ] Extracted information preview and approval workflow
- [x] Provenance and user-confirmed status for facts
- [x] GitHub repository import (optional first increment)
- [ ] User data export and deletion path

**Phase 3 notes.** Profile, education, skills, projects (with technologies, achievements and
contributions), experience, achievements, certifications, publications, career preferences,
document upload/extraction/deletion and public GitHub import are implemented and tested.
Extracted text is stored on the document record and surfaced to its owner; automated parsing into
structured records, and the review/approve UI that will consume it, belong to later phases. Deleting
an account currently cascades through the database (verified by integration test) but has no
user-facing export or deletion endpoint yet.

## 4. AI Gateway and RAG — Phase 4

- [x] Provider-neutral text-generation interface
- [x] Local Ollama adapter
- [x] At least one cloud LLM adapter
- [x] Provider selection by environment/configuration
- [ ] Per-task provider routing
- [x] Provider timeout and bounded retry policy
- [x] Local inference concurrency limit
- [x] Structured JSON generation
- [x] Zod validation of generated output
- [x] Separate embedding-provider interface
- [ ] Local embedding model selected and documented
- [x] pgvector extension enabled
- [x] Knowledge chunking pipeline
- [x] User-scoped vector retrieval
- [x] Retrieval results include source/document references
- [x] Retrieval tests prove user isolation
- [x] Prompt templates are versioned and testable
- [x] AI usage/latency logging avoids secret and unnecessary PII exposure
- [x] Cloud data-sharing behavior documented to users

**Phase 4 notes.** The gateway, both adapters, structured output with Zod validation,
chunking, indexing, user-scoped pgvector retrieval and cited RAG answering are implemented and
tested. Two items remain open deliberately:

- *Local embedding model selected and documented*: `nomic-embed-text:v1.5` is configured and
  documented, but no embedding model is installed on the development machine's Ollama daemon
  (the installed snap build also refuses embeddings), so retrieval has not been exercised against
  a real embedding model. Vector storage, cosine ranking and user isolation were verified against
  a real PostgreSQL/pgvector database using deterministic test embeddings.
- *Per-task provider routing*: the gateway accepts a `task` label for logging and calls
  `generateText`/`generateStructured` per feature, but provider selection is still per-user
  preference rather than per-task overrides.


## 5. Startup and Funding Discovery — Phase 5A

- [x] Source adapter interface defined
- [x] Source configuration and enable/disable controls
- [x] At least one funding/news source integrated
- [x] RSS/API ingestion where available
- [ ] Company normalization and deduplication
- [x] Funding event extraction
- [x] Announcement date and event date represented separately
- [x] Original source URL stored
- [x] Source publication date stored when available
- [x] Retrieval and verification timestamps stored
- [x] AI-extracted facts marked unverified until reviewed
- [x] Rate limits and bounded concurrency enforced
- [x] Source failures logged and surfaced

**Phase 5A notes.** RSS ingestion, funding extraction, evidence storage and source health are
implemented and verified against a live feed. Company normalisation does *exact* domain/slug/alias
matching only — deliberately no fuzzy or similarity-based merging, so the "normalization and
deduplication" item stays open for a reviewed identity-resolution step. Extraction is deterministic
rather than AI-based; AI extraction remains optional and is not wired in.


## 6. Job Discovery — Phase 5B

- [x] Job source adapter interface
- [ ] Official company careers page discovery
- [x] First public ATS adapter implemented
- [x] Additional ATS adapters (Greenhouse, Lever, Ashby) added as appropriate
- [x] Job description extraction
- [x] Internship and entry-level role classification
- [x] Job URL and source URL stored
- [x] Posting and last-checked timestamps stored
- [x] Open/closed/stale/unknown states supported
- [x] Duplicate job detection
- [x] Manual refresh supported
- [ ] Scheduled refresh supported when background jobs are introduced
- [x] User can open the original listing

**Phase 5B notes.** Greenhouse, Lever and Ashby boards are integrated and verified against live
APIs; jobs normalise into one schema with freshness tracking that never closes a listing on a
failed or partial fetch. Remaining open items are intentional:

- *Official careers page discovery*: automatically finding and classifying a company's careers page
  from its homepage is not implemented, so jobs flow only for startups with a known board.
- *Scheduled refresh*: runs are queued and executed by the worker on demand; no repeating scheduler
  is wired up yet. `npm run worker -- --once` can be driven by an external cron.


## 7. Job Matching — Phase 6

- [x] Job requirements normalized into skills/criteria
- [x] User profile features assembled for matching
- [x] Relevant projects retrieved
- [x] Deterministic configurable scoring model
- [x] Score breakdown displayed
- [x] Strengths and skill gaps explained
- [x] Unknown requirements marked as unknown
- [x] AI explanation grounded in source data
- [x] Save/dismiss/shortlist actions
- [x] Match results cached or persisted safely per user

**Phase 6 notes.** All matching items are implemented and tested: deterministic weighted scoring
with weight redistribution, evidence-strength classification, eligibility separate from the score,
requirement extraction cached by content hash, retrieval with an explicit `STRUCTURED_FALLBACK`
mode, AI explanations that cannot alter the score, and per-user persistence with feedback that does
not re-score. Matching is exercised through the PostgreSQL worker.

Two limits are recorded rather than glossed over:

- **Semantic matching is unverified end-to-end.** No embedding model is installed on the development
  machine, so every live run used structured fallback. The semantic path is unit-tested with a fake
  retriever but has never run against real embeddings.
- **Gemini explanations are unverified.** The Ollama explanation path was verified live; the Gemini
  adapter has never been called with a real key.


## 8. Contact Discovery and Verification — Phase 8A

- [ ] Contact source adapter
- [ ] Official careers/recruitment address discovery
- [ ] Publicly listed professional contact discovery where permitted
- [ ] Contact source URL and timestamp stored
- [ ] Syntax validation
- [ ] Domain and DNS checks
- [ ] MX lookup
- [ ] Optional external verification provider adapter
- [ ] Verification result and evidence stored
- [ ] Statuses: verified, likely valid, unknown, invalid, risky
- [ ] UI explains the limits of verification
- [ ] No mailbox-existence guarantee based only on DNS/MX

## 9. Resume Studio — Phase 7

- [x] Base LaTeX template storage
- [x] Template versioning
- [x] Structured resume-tailoring schema
- [x] Retrieve job-relevant approved profile facts
- [x] Select relevant projects based on evidence
- [x] Validate all generated content
- [x] Prevent unsupported claims and invented metrics
- [x] Controlled template renderer
- [x] LaTeX special-character handling
- [x] Tectonic or equivalent compiler integration
- [x] Compilation timeout and resource limits
- [x] PDF generation and storage
- [x] Store LaTeX source and resume version
- [x] Preview and download PDF
- [x] Download source `.tex`
- [x] User review/approval before use in an application

**Phase 7 notes.** All resume items are implemented and verified, including **actual Tectonic
compilation** (Tectonic 0.17.0, real PDF produced and its text extracted). Two items are
interpreted conservatively:

- *Template versioning*: every compiled output is an immutable `ResumeVersion` snapshot of both
  content and template; templates themselves are not separately versioned as revisions.
- *Preview*: the PDF and `.tex` are downloadable through authenticated endpoints. There is no
  rendered preview UI in this phase (backend-only), so "preview" means retrieving the file.

Not verified: Gemini was never called with a real key; the Ollama path was verified live.


## 10. Email Assistant and Delivery — Phase 8B

- [ ] Email draft schema (recipient, subject, body, attachment)
- [ ] Context-aware email drafting
- [ ] User-editable email preview
- [ ] Gmail OAuth connection
- [ ] Least-privilege OAuth scopes
- [ ] Encrypted refresh-token storage
- [ ] Email provider adapter
- [ ] Explicit approval before sending
- [ ] Duplicate-send prevention/idempotency strategy
- [ ] Sent message ID and timestamp stored
- [ ] Send failures and ambiguous outcomes handled safely
- [ ] Disconnect/revoke mailbox integration

## 11. Application Tracker

- [ ] Create application from a saved job
- [ ] Application status workflow
- [ ] Associate resume version with application
- [ ] Associate email draft and sent record
- [ ] Application event history
- [ ] Notes and follow-up date
- [ ] Search/filter applications
- [ ] Basic application metrics

## 12. Background Jobs and Operations

- [ ] Redis service enabled when needed
- [ ] BullMQ queues configured
- [ ] Separate worker entry point
- [ ] Retry policies are operation-specific
- [ ] Job progress and task status persisted
- [ ] Idempotency for repeatable ingestion jobs
- [ ] Local AI generation concurrency limited
- [ ] Worker shutdown is graceful
- [ ] Failed jobs are observable and recoverable

## 13. Frontend

- [ ] React + Vite application
- [ ] Authentication screens
- [ ] Dashboard
- [ ] Profile and knowledge base editor
- [ ] Document import/review screen
- [ ] Job discovery and filters
- [ ] Match explanations
- [ ] Company/funding details with sources
- [ ] Resume studio and preview
- [ ] Email preview and approval screen
- [ ] Application tracker
- [ ] AI provider settings
- [ ] Connected account settings
- [ ] Loading, empty, error and success states
- [ ] Responsive layout and basic accessibility

## 14. Security, Privacy and Quality

- [ ] Per-user access-control tests
- [ ] Input validation on all write endpoints
- [ ] Rate limits and body-size limits
- [ ] Secrets encrypted or securely managed
- [ ] No sensitive tokens in logs
- [ ] Upload type/size validation
- [ ] File storage is not publicly readable by default
- [ ] CORS allowlist configured
- [ ] CSRF protections where applicable
- [ ] Dependency audit process
- [ ] Data export/deletion flow
- [ ] Source attribution for external facts
- [ ] User approval before external email action
- [ ] No fabricated resume details
- [ ] Backup and restore procedure documented

## 15. Deployment and Documentation

- [ ] Docker Compose development setup
- [ ] Production environment variables documented
- [ ] Database migration/deploy procedure
- [ ] Health/readiness probes documented
- [ ] Persistent file storage configured
- [ ] Logs and operational troubleshooting documented
- [ ] Backup strategy
- [ ] Deployment guide
- [ ] Architecture diagram
- [ ] API documentation

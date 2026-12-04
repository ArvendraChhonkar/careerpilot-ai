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

- [ ] Personal profile CRUD
- [ ] Education CRUD
- [ ] Skills CRUD and categorization
- [ ] Experience CRUD
- [ ] Projects CRUD
- [ ] Achievements and certifications CRUD
- [ ] Career preferences CRUD
- [ ] Public links (GitHub, portfolio, LinkedIn, etc.)
- [ ] Resume/document upload with file type and size checks
- [ ] Document text extraction
- [ ] Extracted information preview and approval workflow
- [ ] Provenance and user-confirmed status for facts
- [ ] GitHub repository import (optional first increment)
- [ ] User data export and deletion path

## 4. AI Gateway and RAG — Phase 4

- [ ] Provider-neutral text-generation interface
- [ ] Local Ollama adapter
- [ ] At least one cloud LLM adapter
- [ ] Provider selection by environment/configuration
- [ ] Per-task provider routing
- [ ] Provider timeout and bounded retry policy
- [ ] Local inference concurrency limit
- [ ] Structured JSON generation
- [ ] Zod validation of generated output
- [ ] Separate embedding-provider interface
- [ ] Local embedding model selected and documented
- [ ] pgvector extension enabled
- [ ] Knowledge chunking pipeline
- [ ] User-scoped vector retrieval
- [ ] Retrieval results include source/document references
- [ ] Retrieval tests prove user isolation
- [ ] Prompt templates are versioned and testable
- [ ] AI usage/latency logging avoids secret and unnecessary PII exposure
- [ ] Cloud data-sharing behavior documented to users

## 5. Startup and Funding Discovery — Phase 5A

- [ ] Source adapter interface defined
- [ ] Source configuration and enable/disable controls
- [ ] At least one funding/news source integrated
- [ ] RSS/API ingestion where available
- [ ] Company normalization and deduplication
- [ ] Funding event extraction
- [ ] Announcement date and event date represented separately
- [ ] Original source URL stored
- [ ] Source publication date stored when available
- [ ] Retrieval and verification timestamps stored
- [ ] AI-extracted facts marked unverified until reviewed
- [ ] Rate limits and bounded concurrency enforced
- [ ] Source failures logged and surfaced

## 6. Job Discovery — Phase 5B

- [ ] Job source adapter interface
- [ ] Official company careers page discovery
- [ ] First public ATS adapter implemented
- [ ] Additional ATS adapters (Greenhouse, Lever, Ashby) added as appropriate
- [ ] Job description extraction
- [ ] Internship and entry-level role classification
- [ ] Job URL and source URL stored
- [ ] Posting and last-checked timestamps stored
- [ ] Open/closed/stale/unknown states supported
- [ ] Duplicate job detection
- [ ] Manual refresh supported
- [ ] Scheduled refresh supported when background jobs are introduced
- [ ] User can open the original listing

## 7. Job Matching — Phase 6

- [ ] Job requirements normalized into skills/criteria
- [ ] User profile features assembled for matching
- [ ] Relevant projects retrieved
- [ ] Deterministic configurable scoring model
- [ ] Score breakdown displayed
- [ ] Strengths and skill gaps explained
- [ ] Unknown requirements marked as unknown
- [ ] AI explanation grounded in source data
- [ ] Save/dismiss/shortlist actions
- [ ] Match results cached or persisted safely per user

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

- [ ] Base LaTeX template storage
- [ ] Template versioning
- [ ] Structured resume-tailoring schema
- [ ] Retrieve job-relevant approved profile facts
- [ ] Select relevant projects based on evidence
- [ ] Validate all generated content
- [ ] Prevent unsupported claims and invented metrics
- [ ] Controlled template renderer
- [ ] LaTeX special-character handling
- [ ] Tectonic or equivalent compiler integration
- [ ] Compilation timeout and resource limits
- [ ] PDF generation and storage
- [ ] Store LaTeX source and resume version
- [ ] Preview and download PDF
- [ ] Download source `.tex`
- [ ] User review/approval before use in an application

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

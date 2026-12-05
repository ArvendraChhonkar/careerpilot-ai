# Project documentation

The planning documents live at the repository root so links from issues and pull requests stay
stable. This page is an index and records how Phase 3 changed them, rather than holding second
copies that could drift out of sync.

| Document | Purpose |
| --- | --- |
| [requirements.md](../requirements.md) | Product and technical requirements |
| [goals.md](../goals.md) | Goals and success criteria |
| [checklist_features.md](../checklist_features.md) | Delivery checklist, marked as features are verified |
| [plan.md](../plan.md) | Phased delivery plan |
| [README.md](../README.md) | Setup, API reference, configuration and troubleshooting |

## Phase 3 status (User Knowledge Base)

Implemented and verified in this phase, reflected in `checklist_features.md`:

- Profile, education, skills, projects (with technologies, achievements and contributions),
  experience, achievements, certifications, publications and career preferences.
- Document upload (PDF/DOCX, validated extension + MIME + magic bytes), local storage behind a
  provider interface, text extraction, listing, download and deletion.
- Public GitHub repository import with an explicit unverified-until-confirmed rule.
- Deterministic profile completion scoring.
- Ownership enforced at the query layer; cross-user access returns 404.

Deferred, recorded rather than skipped silently:

- Automated parsing of extracted text into structured records, and the review/approve workflow
  around it. Phase 3 stores extracted text separately from the file and never writes it into
  verified records.
- User-facing data export and account deletion endpoints. Database cascades are in place and
  covered by integration tests.
- RAG and AI generation (Phase 4), job matching (Phase 6), LaTeX resume generation (Phase 7), plus email — see below.

## Phase 4 status (AI Gateway and RAG)

Implemented and verified:

- Provider-neutral generation and embedding interfaces with a provider registry and selector.
- Ollama generation/embedding adapters and a Gemini generation adapter.
- Per-user AI consent (`AIUserSettings`); cloud is off by default and requires an explicit opt-in.
- Structured output requested as JSON and always re-validated with Zod.
- Chunking, source adapters for every knowledge-base module, idempotent indexing with content
  hashing, failure isolation, and index status tracking.
- User-scoped pgvector retrieval (filter applied in SQL) and cited RAG answering with label
  mapping and prompt-injection hardening.

Verified against real infrastructure:

- All four migrations apply to a fresh PostgreSQL with pgvector.
- Vector insert, cosine ranking, the HNSW index, the similarity threshold, unique constraints,
  cascade deletion and cross-user isolation were executed against a real database.

Not verified, and recorded rather than assumed:

- End-to-end retrieval with a real embedding model. The development machine's Ollama build does
  not serve embeddings and no embedding model is installed; `EMBEDDING_DIMENSIONS=768` is set for
  `nomic-embed-text:v1.5`. Indexing fails loudly (`503`) rather than silently producing an empty
  index when embeddings are unavailable.
- Gemini generation was implemented against the `@google/genai` 3.7.0 type definitions but was
  never called with a real API key. Cloud consent enforcement is covered by tests.

## Phase 5 status (Startup and Job Discovery)

Implemented and verified:

- Funding RSS ingestion with a dependency-free parser, article de-duplication by content hash,
  deterministic funding extraction, evidence storage and source health tracking.
- Greenhouse, Lever and Ashby job-board adapters normalising into one Zod-validated job schema.
- Job freshness tracking that never closes a listing on a failed, rate-limited or partial fetch.
- PostgreSQL-backed discovery worker with `FOR UPDATE SKIP LOCKED` claiming, leases, retry backoff
  and recovery of runs orphaned by a crashed worker.
- SSRF-protected fetching used for every outbound request, including per-hop redirect validation
  and DNS checks against all resolved addresses.
- Per-user runs and saved jobs, shared public startup/job/funding records, admin-only manual entry.

Verified against live external services:

- `techcrunch.com/feed/` ingested end to end: 23 articles stored, 2 funding events with evidence,
  source marked HEALTHY.
- Live Greenhouse (750 jobs), Lever (10) and Ashby (185) payloads normalised with **zero schema
  failures** (945 real jobs), which is where the Ashby `isRemote` and Greenhouse `first_published`
  behaviours were discovered.
- All five migrations applied to a fresh PostgreSQL with pgvector; atomic claiming, lease recovery,
  unique constraints, cascades and default status filtering executed against the real database.

Not verified, and recorded rather than assumed:

- The frontend is deferred by agreement; there is no React client yet.
- Scheduled/periodic refresh is not wired up (manual trigger and worker only).
- Automatic careers-page discovery from a company homepage is not implemented.
- Company identity resolution is exact-match only; no fuzzy merging.


## Phase 6 status (Job Matching)

Implemented and verified:

- Deterministic weighted scoring over six components, with N/A components excluded and their
  weight redistributed rather than scored as zero.
- Evidence-strength classification; declared skills outrank project and inferred evidence, and
  unconfirmed imported repository data never counts.
- Curated alias matching with exact normalised comparison and no fuzzy matching.
- Requirement extraction from description text, cached by content hash and parser version, with
  every excerpt validated against the source.
- Eligibility evaluated separately from the score, with four states and per-check evidence.
- Retrieval with an explicit `SEMANTIC` / `STRUCTURED_FALLBACK` mode.
- AI explanations that cannot change the score, drop invented citations, and remove claims about
  projects the user does not have; deterministic fallback when no provider is available.
- PostgreSQL-backed matching worker reusing the discovery worker's lease design.

Verified against real infrastructure and a real model:

- All six migrations applied to a fresh PostgreSQL with pgvector; requirements, runs, matches,
  feedback, atomic claiming, lease recovery, cascade and ownership behaviour executed for real.
- A live run against Ollama (`qwen25-coder-3b`) produced a stored match and an AI explanation.

Not verified, and recorded rather than assumed:

- Semantic retrieval: no embedding model is installed here, so semantic matching has never run
  end-to-end. Every live run used structured fallback.
- Gemini: never called with a real key.

Two defects were found by running the live path and then fixed: a single-component match was
reported as 0/100 instead of scoring, and the explanation prompt contained an example project name
the model echoed back as fact.


## Phase 7 status (Resume Generation)

Implemented and verified:

- Structured AI output (bullets and categories only) assembled with database-sourced facts; the
  model never produces LaTeX.
- Evidence validation rejecting unowned project ids, unsupported numbers, invented employers and
  undeclared skills.
- Deterministic project selection with a curated domain-relation map, plus pin/exclude/limit.
- Controlled template renderer with full LaTeX escaping, http/https-only links and rejection of
  `\input`, `\include`, `\write18` and `\openout`.
- Built-in ATS template seeded at startup; custom templates stored privately and owned per user.
- Safe ZIP import: direct central-directory parsing, traversal and symlink rejection, size and
  count limits.
- Tectonic compilation with no shell, a minimal environment, `--untrusted`, a temporary workspace,
  timeout, output cap and a concurrency limit of 1.
- Immutable version history; approval required before compilation; edits never overwritten.
- Deterministic quality report with keyword coverage, explicitly not an ATS score.

Verified for real:

- Tectonic 0.17.0 installed and executing: a real PDF compiled, its text extracted (name, summary,
  education dates, skills, AI-written bullet) — via both the module and the HTTP API.
- A live generation with real Ollama, approved and compiled in 0.685 s.
- All seven migrations applied to a fresh PostgreSQL; ownership, uniqueness, cascade and lease
  recovery exercised against it.

Not verified:

- Gemini has never been called with a real key.
- PDF text is not re-extracted to confirm every section rendered; validity and page count are.


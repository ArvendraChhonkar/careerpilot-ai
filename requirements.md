# CareerPilot AI — Project Requirements

**Document type:** Product and technical requirements  
**Project status:** Initial specification  
**Initial audience:** 3 users; designed to scale modestly to approximately 10–15 users  
**Primary development language:** JavaScript (ES Modules)

## 1. Product Overview

CareerPilot AI is a multi-user job and internship discovery and application-assistance platform. It discovers relevant opportunities, researches companies and funding announcements, matches opportunities against each user's verified professional profile, prepares tailored LaTeX resumes and personalized email drafts, and helps users manage applications.

The platform combines deterministic software, retrieval, local AI inference and optional cloud AI APIs. AI providers must be replaceable without changing business modules.

**Core principle:** automate research and preparation, but require explicit user approval before sending an email or submitting an application. The system must never invent qualifications, project outcomes, contact details or job facts.

## 2. Product Goals

1. Find relevant internships and entry-level roles, prioritizing startups with recent, verifiable funding announcements.
2. Discover openings from official company career pages and supported public job-board/ATS sources.
3. Explain why each opening matches a user's skills, experience, projects, education and preferences.
4. Maintain a user-controlled professional knowledge base that can be reused across applications.
5. Generate truthful, role-specific resumes from user-approved facts and LaTeX templates.
6. Draft natural, concise outreach/application emails using verified job and user context.
7. Discover public company/recruitment contacts and communicate the confidence and limits of email verification.
8. Send approved emails through each user's connected email account and track application activity.
9. Support local inference and cloud inference through a common provider interface.
10. Protect each user's profile, documents, credentials and application history from other users.

## 3. Target Users and Main Use Cases

### 3.1 Target users

- Students seeking internships, research internships and entry-level roles.
- Early-career candidates seeking roles aligned with their skills and projects.
- Initially 3 users, with a modest expected user base of 10–15 users.

### 3.2 Primary user journey

1. A user registers and creates a profile.
2. The user enters education, skills, experience, projects, preferences and links, or imports a resume/document for extraction.
3. The user reviews and approves extracted facts.
4. The system discovers startups, funding events and openings from supported sources.
5. The system checks whether openings are current and stores their source URLs and verification timestamps.
6. The matching engine ranks opportunities and explains strengths and skill gaps.
7. The user selects an opportunity and asks the system to prepare an application.
8. The system retrieves relevant profile facts and creates a structured resume-tailoring plan.
9. The user reviews the facts and generated content; the system renders the approved content into a LaTeX template and compiles a PDF.
10. The system discovers relevant public contact information, checks the email address using available signals, and reports the verification status honestly.
11. The system drafts a contextual email and attaches the selected resume after user review.
12. The user explicitly approves sending. The platform sends through the user's connected provider and records the result.
13. The user tracks the application and its follow-up events.

## 4. Functional Requirements

Priority definitions:
- **P0:** Required for the first useful release.
- **P1:** Important after the core workflow works.
- **P2:** Later enhancement.

### 4.1 Accounts, authentication and authorization

- **FR-AUTH-01 (P0):** Users can register, log in and log out.
- **FR-AUTH-02 (P0):** Passwords are stored using a modern password-hashing algorithm such as Argon2id; plaintext passwords are never stored.
- **FR-AUTH-03 (P0):** Authenticated API routes identify the current user server-side.
- **FR-AUTH-04 (P0):** A user can only read or modify records they own.
- **FR-AUTH-05 (P1):** Refresh-token rotation, revocation and session management are supported.
- **FR-AUTH-06 (P1):** Roles such as `USER` and `ADMIN` can be added without changing ownership rules.
- **FR-AUTH-07 (P1):** Registration, login and sensitive endpoints are rate-limited.

### 4.2 User profile and knowledge base

- **FR-KB-01 (P0):** Each user has a structured profile containing personal/contact details, education, skills, experience, projects, achievements, certifications, links and job preferences.
- **FR-KB-02 (P0):** Users can create, edit, view and delete their own profile facts.
- **FR-KB-03 (P0):** Project records can include descriptions, technologies, contribution details, links, dates and user-confirmed outcomes.
- **FR-KB-04 (P1):** Users can upload resumes and supporting documents.
- **FR-KB-05 (P1):** The system can extract candidate facts from uploaded documents, show the extracted result and require user approval before adding facts to the trusted profile.
- **FR-KB-06 (P1):** Users can import public GitHub repository metadata and README content, then approve any extracted claims.
- **FR-KB-07 (P1):** Documents can be chunked, embedded and retrieved through a user-scoped retrieval pipeline.
- **FR-KB-08 (P1):** Users can inspect, correct and delete indexed knowledge.
- **FR-KB-09 (P0):** Structured facts are stored relationally; semantic retrieval is supplementary and does not replace structured records.

### 4.3 Company and funding discovery

- **FR-FUND-01 (P1):** The system can ingest startup and funding announcements from configured sources.
- **FR-FUND-02 (P1):** Every funding event stores its source name, source URL, announcement date, round/stage, amount/currency when available, investors when available and retrieval/verification timestamps.
- **FR-FUND-03 (P1):** The system distinguishes the announcement date from the date the event occurred, where both are known.
- **FR-FUND-04 (P1):** AI-extracted facts are linked to source evidence and marked unverified until checked.
- **FR-FUND-05 (P1):** The system avoids presenting funding as proof that a company is hiring.
- **FR-FUND-06 (P2):** Users can filter companies by location, sector, funding stage and recency.

### 4.4 Job discovery and freshness

- **FR-JOB-01 (P0/P1):** The system stores job title, company, description, location, work mode, job type, requirements, application URL, source URL and timestamps.
- **FR-JOB-02 (P1):** The system obtains listings from official company career pages and supported public ATS/job-board feeds where permitted.
- **FR-JOB-03 (P1):** Initial ATS adapters may include Greenhouse, Lever and Ashby where public endpoints are available and their terms permit use.
- **FR-JOB-04 (P1):** Duplicate listings are detected using source IDs and normalized company/title/location information.
- **FR-JOB-05 (P1):** Listings have explicit states such as `OPEN`, `CLOSED`, `STALE` and `UNKNOWN`.
- **FR-JOB-06 (P1):** Each listing stores `last_checked_at` and, where available, its original posting date.
- **FR-JOB-07 (P0):** Users can view the original job/source URL; the platform must not imply a listing is current without a recent check.
- **FR-JOB-08 (P2):** Scheduled discovery refreshes configured sources.

### 4.5 Job matching and recommendations

- **FR-MATCH-01 (P1):** The system compares job requirements with the user's structured profile and relevant approved project evidence.
- **FR-MATCH-02 (P1):** A configurable, deterministic scoring method produces a match score.
- **FR-MATCH-03 (P1):** The score can be broken down into skills, projects, education, experience and preferences.
- **FR-MATCH-04 (P1):** The system explains positive matches and missing/uncertain requirements.
- **FR-MATCH-05 (P1):** The LLM may extract or explain information but must not invent the numerical score.
- **FR-MATCH-06 (P1):** Users can save, dismiss or mark a job as interesting.

### 4.6 Contact discovery and email validation

- **FR-CONTACT-01 (P1):** The system can collect publicly listed company recruitment contacts and named professional contacts when available from permitted sources.
- **FR-CONTACT-02 (P1):** Each contact stores its source URL, discovery date, role/name when known and contact type.
- **FR-CONTACT-03 (P1):** Email validation includes syntax and domain checks and DNS MX lookup.
- **FR-CONTACT-04 (P1):** Optional third-party verification providers can be integrated behind an adapter.
- **FR-CONTACT-05 (P0):** The UI distinguishes `VERIFIED`, `LIKELY_VALID`, `UNKNOWN`, `INVALID` and `RISKY`.
- **FR-CONTACT-06 (P0):** The system never claims that syntax or MX checks prove an individual mailbox exists.
- **FR-CONTACT-07 (P1):** SMTP probing is not treated as definitive; many providers suppress mailbox-level responses.

### 4.7 AI provider abstraction and orchestration

- **FR-AI-01 (P0):** Business modules call a provider-neutral AI service, not a vendor SDK directly.
- **FR-AI-02 (P0):** At least one local provider adapter and one cloud provider adapter can be configured.
- **FR-AI-03 (P0):** Provider selection is controlled through configuration and can later be customized per user/task.
- **FR-AI-04 (P0):** Provider-specific credentials are stored in environment secrets or encrypted user settings, never in source control.
- **FR-AI-05 (P0):** Structured outputs are validated with schemas (for example, Zod) before use.
- **FR-AI-06 (P1):** Timeouts, bounded retries, rate limits and fallback behavior are implemented.
- **FR-AI-07 (P1):** Local inference concurrency is limited to protect low-memory machines.
- **FR-AI-08 (P1):** Embedding generation has a separate provider interface from text generation.
- **FR-AI-09 (P1):** Prompts, provider/model identifiers, latency and usage metadata may be logged without exposing secrets or unnecessary personal data.
- **FR-AI-10 (P0):** User data sent to cloud providers is minimized and disclosed to the user; provider routing must respect user configuration and consent.

### 4.8 Resume tailoring and LaTeX generation

- **FR-RES-01 (P1):** Users can create and manage LaTeX resume templates.
- **FR-RES-02 (P1):** A job-specific resume is generated from user-approved profile facts and relevant retrieved evidence.
- **FR-RES-03 (P1):** The LLM returns structured resume content rather than unrestricted LaTeX source.
- **FR-RES-04 (P1):** A deterministic renderer inserts validated content into a controlled template.
- **FR-RES-05 (P1):** LaTeX special characters are safely escaped or handled through controlled template helpers.
- **FR-RES-06 (P1):** The system compiles a PDF using a local compiler such as Tectonic and reports compilation errors safely.
- **FR-RES-07 (P0):** Generated content must not fabricate skills, employers, dates, grades, metrics, publications or achievements.
- **FR-RES-08 (P1):** Every generated resume is versioned and associated with its job/application and source profile facts.
- **FR-RES-09 (P1):** Users can preview, download and approve a resume before it is attached to an email.

### 4.9 Email drafting and delivery

- **FR-EMAIL-01 (P1):** The system drafts role-specific emails using the job, verified contact information and approved user facts.
- **FR-EMAIL-02 (P1):** Drafts include a subject, recipient, body and optional resume attachment reference.
- **FR-EMAIL-03 (P0):** Users can edit and preview the complete email before sending.
- **FR-EMAIL-04 (P0):** Sending requires an explicit user action for that message.
- **FR-EMAIL-05 (P1):** Users can connect their own mailbox using OAuth 2.0.
- **FR-EMAIL-06 (P1):** OAuth tokens are encrypted at rest and never exposed to the frontend.
- **FR-EMAIL-07 (P1):** Sending is performed through an adapter, initially Gmail API; other providers can be added later.
- **FR-EMAIL-08 (P1):** The system records sent-message identifiers, timestamps, recipient and delivery/send outcome where provided by the provider.
- **FR-EMAIL-09 (P0):** The system must not send bulk unsolicited email or bypass provider limits, consent requirements or applicable laws/policies.

### 4.10 Application tracking

- **FR-APP-01 (P1):** Users can create an application record from a job.
- **FR-APP-02 (P1):** Applications have configurable statuses such as `SAVED`, `PREPARING`, `READY`, `APPLIED`, `INTERVIEW`, `OFFER`, `REJECTED` and `WITHDRAWN`.
- **FR-APP-03 (P1):** Applications store the resume version, email draft/sent record and relevant events.
- **FR-APP-04 (P2):** Users can schedule follow-up reminders and record outcomes.
- **FR-APP-05 (P1):** Users can view application history and basic analytics.

### 4.11 Background processing

- **FR-QUEUE-01 (P1):** Slow discovery, embedding, resume and email-related operations run as background jobs.
- **FR-QUEUE-02 (P1):** Jobs have status, progress, retry policy and failure information.
- **FR-QUEUE-03 (P1):** Redis and BullMQ are used when asynchronous workloads are introduced.
- **FR-QUEUE-04 (P0):** Phase 1 may run without Redis; queue infrastructure must not be required for a basic health check.

## 5. Non-Functional Requirements

### 5.1 Security and privacy

- Store passwords using Argon2id or an equivalent approved password-hashing algorithm.
- Use HTTPS in deployed environments.
- Use secure, HTTP-only, same-site cookies for browser sessions where cookie-based authentication is selected.
- Apply CSRF protection when using cookie-based authentication.
- Validate and normalize all inputs on the server.
- Use least-privilege OAuth scopes.
- Encrypt mailbox tokens and other sensitive integration credentials at rest.
- Never commit `.env`, API keys, OAuth secrets, tokens or user documents to source control.
- Enforce user ownership in every query and service boundary.
- Apply rate limits and request-size limits.
- Sanitize logs and avoid logging credentials, access tokens, full private documents or unnecessary personal data.
- Provide a way to disconnect integrations and delete user data.

### 5.2 Reliability and data quality

- Preserve source URLs and timestamps for external facts.
- Clearly label unknown or stale data.
- Use idempotency or deduplication for ingestion and email-send operations.
- Do not automatically retry an email send when the outcome is ambiguous; verify provider state or require user review to avoid duplicate messages.
- Validate AI outputs before persisting or acting on them.
- Make background jobs retryable only where the operation is safe to repeat.

### 5.3 Performance and hardware constraints

The initial development machine has approximately 8 GB system RAM and an NVIDIA RTX 2050 Mobile with 4 GB VRAM.

- The application must work without a local LLM running.
- Local inference must be optional and replaceable with a cloud API.
- Local model concurrency should default to one request at a time.
- Start with a small quantized model and conservative context size; test actual memory use rather than assuming a model fits entirely in VRAM.
- Avoid running unnecessary containers and workers during development.
- Use pagination for list endpoints and bounded concurrency for scraping.
- Do not load large resumes or documents into API memory unnecessarily.

### 5.4 Scalability and maintainability

- Begin as a modular monolith.
- Separate routes/controllers, services, repositories and provider adapters.
- Keep external integrations behind interfaces.
- Use database migrations and version-controlled configuration.
- Use structured logs and a consistent error response format.
- Keep background workers separately executable from the HTTP API.
- Support deployment to a single server initially, with clear extraction boundaries if scaling later requires it.

### 5.5 Accessibility and usability

- Provide clear status messages and actionable error details without leaking internals.
- Show evidence/source links alongside external company/job facts.
- Provide review screens before facts become trusted profile data and before emails are sent.
- Clearly distinguish AI suggestions from user-confirmed information.

## 6. Data Ownership and Trust Model

Each user's private data is tenant-scoped. At minimum, profile, skills, projects, documents, embeddings, resume versions, connected accounts, drafts and applications belong to one user.

Shared company, funding and public job records may be globally stored, but a user's saved jobs, notes, matching results and applications are private. The design must not accidentally leak private user context through shared caches, vector retrieval, logs or background workers.

Every user-provided or AI-extracted fact should have provenance where practical:
- origin (`USER_ENTERED`, `RESUME_IMPORT`, `GITHUB_IMPORT`, `AI_SUGGESTED`, etc.);
- source reference;
- approval state;
- created/updated timestamps.

AI-generated content is a draft until reviewed. User-approved source facts remain the authority.

## 7. External Source and Compliance Requirements

- Prefer documented APIs, public feeds and official career/ATS endpoints.
- Follow website terms, robots.txt guidance, rate limits and applicable law.
- Do not bypass authentication, CAPTCHAs, paywalls or technical access controls.
- Store the original URL and retrieval timestamp for external information.
- Respect data deletion and provider policies.
- Do not scrape personal contact information from restricted sources. Use publicly and legitimately available business contact details.
- Do not claim an email is deliverable based solely on syntax or MX results.

## 8. Initial Release Scope

The first working release should focus on the complete user workflow, but development will be incremental.

**Foundation first:** Express backend, PostgreSQL/pgvector, Prisma, environment configuration, validation, structured logging, error handling and health/readiness endpoints.

**Not included in Phase 1:** authentication, AI integration, RAG, scraping, job matching, email sending, resume generation, frontend screens or background queues. These are later phases and must not be pulled into the initial foundation implementation unless specifically requested.

## 9. Acceptance Principles

The project is acceptable when:

1. The backend can be started from documented instructions on a clean development environment.
2. Configuration and secrets are externalized.
3. Database migrations can be applied reproducibly.
4. Health and readiness endpoints correctly report application and database state.
5. Automated tests cover the foundation's critical behavior.
6. Errors are structured and do not expose secrets or stack traces in production responses.
7. The design leaves clean seams for future AI, email, scraping and queue adapters.
8. The system remains usable when no local LLM or cloud AI key is configured.

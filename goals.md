# CareerPilot AI — Goals and Success Criteria

## 1. Product Vision

Build a trustworthy AI-assisted career platform that helps students and early-career candidates discover relevant opportunities and prepare high-quality, truthful applications with less repetitive work.

CareerPilot AI should behave like a research and application copilot: it finds evidence, organizes a candidate's professional context, recommends suitable roles and prepares application materials. The user remains in control of factual claims and every outgoing email.

## 2. Primary Goals

### G1 — Discover relevant opportunities

Find internships, research internships and entry-level jobs that fit a user's career preferences. Prioritize startups with recent funding signals while separately verifying whether a relevant opening exists.

**Success looks like:**
- Job records have an original source URL and a last-checked timestamp.
- Funding events have a source URL and dates.
- Users can filter and browse relevant opportunities.
- Closed, stale and unknown listings are not presented as confirmed open roles.

### G2 — Build a reusable professional knowledge base

Allow each user to maintain a structured, editable, user-controlled record of skills, education, experience, projects and supporting documents.

**Success looks like:**
- Users can edit their profile and project details.
- Imported facts are reviewed before being trusted.
- Relevant facts can be retrieved for a specific job.
- Retrieval is strictly isolated by user.

### G3 — Match opportunities transparently

Calculate a repeatable match score and explain the evidence behind the result.

**Success looks like:**
- Scores are calculated by deterministic application logic.
- Users can see matched skills, supporting projects and gaps.
- Uncertain requirements are identified rather than guessed.

### G4 — Generate truthful, targeted resumes

Use user-approved facts and controlled LaTeX templates to produce job-specific resumes.

**Success looks like:**
- Generated content is linked to known profile facts.
- The user can inspect the content before PDF compilation or use.
- The LaTeX template remains maintainable and reusable.
- Each generated resume is versioned and downloadable.

### G5 — Prepare relevant outreach emails

Generate concise, human-sounding emails grounded in the actual role, company, recipient information and candidate profile.

**Success looks like:**
- Drafts are editable.
- Recipient confidence is visible.
- Emails are never sent without explicit approval.
- Sending outcomes are recorded without accidentally duplicating messages.

### G6 — Support local and cloud AI interchangeably

Keep AI inference behind provider adapters so deployment and cost choices can change without rewriting application features.

**Success looks like:**
- Local inference can run through a local provider adapter.
- A cloud provider can be substituted by configuration.
- Core features have useful non-LLM fallbacks where practical.
- Embeddings and text generation are abstracted separately.

### G7 — Provide secure multi-user operation

Support approximately 3 initial users and a modest growth target of 10–15 users without introducing premature microservices complexity.

**Success looks like:**
- Authentication is secure.
- Every private record is user-scoped.
- Connected account credentials are protected.
- The modular monolith can be deployed and maintained by a small team or one developer.

## 3. Engineering Goals

- Use JavaScript (ES Modules) as the primary application language.
- Use React + Vite for the web client and Node.js + Express for the API.
- Use PostgreSQL as the primary relational database and pgvector for semantic retrieval.
- Use Prisma for schema management and ordinary database access; use carefully reviewed raw SQL where pgvector features require it.
- Use Zod for request and AI-output validation.
- Keep providers and external source integrations behind adapters.
- Use Docker Compose for reproducible local infrastructure.
- Introduce Redis + BullMQ when long-running/background work is implemented, rather than making Phase 1 depend on it.
- Prefer free/open-source development tools and free service tiers where available; do not make product architecture dependent on a particular provider's free tier.

## 4. Explicit Non-Goals

CareerPilot AI is not intended to:

- Apply to jobs or send emails without the user's review and explicit action.
- Guarantee that a job listing is still open or that an email will be delivered.
- Bypass website access controls, rate limits or provider restrictions.
- Fabricate experience, skills, project metrics, grades, publications or credentials.
- Replace a user's judgment about whether a role or company is appropriate.
- Become a microservice platform in its initial release.
- Require a local LLM to be available for the rest of the application to function.
- Depend on a paid vector database or paid scraping service for the basic product.

## 5. Constraints and Assumptions

- Initial user count: approximately 3; design target: 10–15 users.
- Development environment: Ubuntu on a laptop with 8 GB system RAM and RTX 2050 Mobile with 4 GB VRAM.
- Local model inference is optional and must be memory-conscious.
- Local AI quality and speed will vary with quantization, context length, GPU offloading and concurrent system load.
- Cloud APIs may have free allowances, quotas or pricing changes; the system must support provider replacement.
- Funding and job information may be incomplete, delayed or removed by source websites.
- Email verification is probabilistic. Syntax, DNS and MX checks cannot conclusively establish that a mailbox is deliverable.

## 6. Product Quality Principles

1. **Evidence before confidence:** show where company, funding and job details came from.
2. **Truth before persuasion:** application materials must remain factually accurate.
3. **Human approval before external action:** no silent email sending or application submission.
4. **Private by default:** user profiles, documents, retrieval and integrations are isolated.
5. **Replaceable infrastructure:** AI, email, scraping and storage providers are adapters.
6. **Small, testable increments:** ship a working phase before adding the next one.
7. **Free-first, not free-tier-dependent:** prefer open-source and low-cost options while preserving portability.

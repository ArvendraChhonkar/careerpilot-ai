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
- RAG, embeddings, AI generation, job discovery, matching and email — later phases.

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

// Skill names appear in many spellings: "PyTorch", "pytorch", "Torch",
// "PyTorch Lightning". Normalisation is deliberately conservative: case,
// whitespace, punctuation and a short curated alias list only.
//
// There is NO fuzzy matching. "Python" must never match "Java", "React" must
// not match "React Native", and "TensorFlow" must not match "PyTorch", because
// a wrong match inflates a score the user relies on.

export const ALIAS_VERSION = 'v1';

// Canonical form -> accepted spellings. Only genuine equivalences belong here.
const ALIAS_GROUPS = {
  'node.js': ['nodejs', 'node js', 'node'],
  'postgresql': ['postgres', 'psql', 'pg'],
  'javascript': ['js', 'ecmascript'],
  'typescript': ['ts'],
  'pytorch': ['torch', 'pytorch lightning'],
  'tensorflow': ['tf', 'tensorflow 2'],
  'scikit-learn': ['sklearn', 'scikit learn'],
  'kubernetes': ['k8s'],
  'docker': ['docker engine', 'containerization'],
  'continuous integration': ['ci', 'ci/cd', 'cicd'],
  'machine learning': ['ml'],
  'deep learning': ['dl'],
  'natural language processing': ['nlp'],
  'computer vision': ['cv'],
  'artificial intelligence': ['ai'],
  'amazon web services': ['aws'],
  'google cloud platform': ['gcp', 'google cloud'],
  'representational state transfer': ['rest', 'restful'],
  'structured query language': ['sql'],
  'c++': ['cpp', 'c plus plus'],
  'c#': ['csharp', 'c sharp'],
  '.net': ['dotnet', 'asp.net'],
  'react': ['react.js', 'reactjs'],
  'vue': ['vue.js', 'vuejs'],
  'next.js': ['nextjs'],
  'express': ['express.js', 'expressjs'],
  'matplotlib': ['pyplot'],
  'pandas': ['pandas library'],
  'numpy': ['np'],
  'opencv': ['open cv', 'cv2'],
  'hugging face': ['huggingface', 'hf transformers'],
  'large language model': ['llm', 'llms'],
  'retrieval augmented generation': ['rag'],
  'relational database': ['rdbms'],
  'minimum viable product': ['mvp'],
  'user experience': ['ux'],
  'user interface': ['ui'],
  'application programming interface': ['api', 'apis'],
  'linux': ['gnu/linux', 'ubuntu'],
  'git': ['github', 'gitlab', 'version control'],
};

// Reverse index for lookups: every spelling -> canonical form.
const ALIAS_INDEX = (() => {
  const index = new Map();
  for (const [canonical, spellings] of Object.entries(ALIAS_GROUPS)) {
    index.set(canonical, canonical);
    for (const spelling of spellings) index.set(spelling, canonical);
  }
  return index;
})();

// Lowercase, unify separators, drop punctuation that carries no meaning.
export function normalizeSkillKey(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[._/]/g, ' ')
    .replace(/[^a-z0-9+#\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Resolves a raw name to its canonical key. Unaliased names fall back to their
// normalised form, so matching still works for anything not in the table.
export function canonicalSkillKey(name) {
  const normalized = normalizeSkillKey(name);
  if (!normalized) return '';
  return ALIAS_INDEX.get(normalized) ?? normalized;
}

// Two names refer to the same skill only if their canonical keys are equal.
export function sameSkill(a, b) {
  const left = canonicalSkillKey(a);
  return left !== '' && left === canonicalSkillKey(b);
}

// Display form: canonical names are shown in their conventional casing.
const DISPLAY_NAMES = {
  'node.js': 'Node.js', 'postgresql': 'PostgreSQL', 'javascript': 'JavaScript',
  'typescript': 'TypeScript', 'pytorch': 'PyTorch', 'tensorflow': 'TensorFlow',
  'scikit-learn': 'scikit-learn', 'kubernetes': 'Kubernetes', 'docker': 'Docker',
  'machine learning': 'Machine Learning', 'deep learning': 'Deep Learning',
  'natural language processing': 'NLP', 'computer vision': 'Computer Vision',
  'artificial intelligence': 'AI', 'amazon web services': 'AWS',
  'google cloud platform': 'GCP', 'c++': 'C++', 'c#': 'C#', '.net': '.NET',
  'sql': 'SQL', 'aws': 'AWS', 'gcp': 'GCP', 'ai': 'AI', 'ml': 'ML', 'nlp': 'NLP',
  'cv': 'CV', 'llm': 'LLM', 'llms': 'LLMs', 'rag': 'RAG', 'api': 'API',
};

export function displayNameFor(rawName) {
  const key = canonicalSkillKey(rawName);
  return DISPLAY_NAMES[key] ?? String(rawName ?? '').trim().slice(0, 80);
}

export function aliasesFor(canonical) {
  const key = canonicalSkillKey(canonical);
  return [key, ...(ALIAS_GROUPS[key] ?? [])];
}

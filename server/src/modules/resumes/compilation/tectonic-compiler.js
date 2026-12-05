import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, stat, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkPdf } from './pdf-validation.js';

// Tectonic compilation.
//
// Security properties, each deliberate:
//  - spawn() with an argument array: no shell, so nothing in a filename or a
//    document can be interpreted as a command.
//  - a fresh temporary directory per compile, outside the app tree, removed in
//    a finally block so a failure or timeout cannot leave artefacts behind.
//  - a minimal environment: the child never inherits API keys or DB URLs.
//  - --untrusted disables shell escape and file reads beyond the workspace.
//  - bounded wall clock and bounded output size.
//  - a concurrency gate so a 4-core laptop is not asked to run several TeX
//    processes at once.

export class CompilationError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CompilationError';
    this.code = code;
    this.details = details;
  }
}

// Simple counting semaphore. Compilations are serialised by default.
export function createCompilationLimiter(limit = 1) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= limit || queue.length === 0) return;
    active += 1;
    const { run, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(run)
      .then(resolve, reject)
      .finally(() => { active -= 1; next(); });
  };
  return {
    run(task) {
      return new Promise((resolve, reject) => { queue.push({ run: task, resolve, reject }); next(); });
    },
    get pending() { return queue.length; },
    get active() { return active; },
  };
}

function childEnv() {
  // Deliberately minimal: PATH for the compiler, HOME for its cache, and
  // nothing else. No DATABASE_URL, no API keys, no OAuth secrets.
  return {
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME ?? '/tmp',
    PATH_TEXCACHE: process.env.HOME ? path.join(process.env.HOME, '.cache', 'Tectonic') : '/tmp',
  };
}

export function createTectonicCompiler({
  executable = 'tectonic',
  timeoutMs = 30_000,
  maxOutputBytes = 10 * 1024 * 1024,
  limiter = createCompilationLimiter(1),
  spawnImpl = spawn,
  logger,
} = {}) {
  return Object.freeze({
    executable,

    // Distinguishes "compiler missing" (a configuration problem, reported as
    // 503) from "document failed" (the template or content). Checked on demand
    // so the API starts without Tectonic installed.
    async isAvailable() {
      return new Promise((resolve) => {
        let child;
        try {
          child = spawnImpl(executable, ['--version'], { env: childEnv(), timeout: 5000 });
        } catch {
          resolve(false); return;
        }
        child.once('error', () => resolve(false));
        child.once('close', (code) => resolve(code === 0));
        child.stdout?.resume?.();
        child.stderr?.resume?.();
      });
    },

    async compile(latex, { mainFile = 'resume.tex' } = {}) {
      if (typeof latex !== 'string' || latex.trim() === '') {
        throw new CompilationError('EMPTY_DOCUMENT', 'There is no LaTeX source to compile.');
      }
      if (Buffer.byteLength(latex, 'utf8') > maxOutputBytes) {
        throw new CompilationError('DOCUMENT_TOO_LARGE', 'The LaTeX source exceeds the size limit.');
      }

      return limiter.run(async () => {
        const workspace = await mkdtemp(path.join(tmpdir(), 'careerpilot-latex-'));
        try {
          await writeFile(path.join(workspace, mainFile), latex, 'utf8');
          const outputDir = path.join(workspace, 'out');
          await mkdir(outputDir, { recursive: true });

          const result = await runTectonic({
            workspace, outputDir, mainFile, executable, timeoutMs, spawnImpl,
          });

          const pdfPath = path.join(outputDir, `${mainFile.replace(/\.tex$/, '')}.pdf`);
          const info = await stat(pdfPath).catch(() => null);
          if (!info) {
            throw new CompilationError('NO_OUTPUT', 'The compiler produced no PDF.', result.stderr.slice(0, 500));
          }
          if (info.size === 0) {
            throw new CompilationError('EMPTY_PDF', 'The compiler produced an empty PDF.');
          }
          if (info.size > maxOutputBytes) {
            throw new CompilationError('OUTPUT_TOO_LARGE', 'The compiled PDF exceeds the size limit.');
          }

          const buffer = await readFile(pdfPath);
          const check = checkPdf(buffer);
          if (!check.valid) {
            throw new CompilationError('INVALID_PDF', 'The compiled file is not a valid PDF.', check.reason);
          }

          logger?.info({ bytes: buffer.length, pages: check.pageCount }, 'Resume compiled');
          return {
            pdf: buffer,
            pageCount: check.pageCount,
            warnings: result.stderr.split('\n').filter((line) => /warning/i.test(line)).slice(0, 10),
          };
        } finally {
          // Always removed: no artefacts, no leaked source, no disk growth.
          await rm(workspace, { recursive: true, force: true }).catch(() => {});
        }
      });
    },
  });
}

function runTectonic({ workspace, outputDir, mainFile, executable, timeoutMs, spawnImpl }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(
        executable,
        [
          '--outdir', outputDir,
          // Refuses \write18 and reads outside the workspace.
          '--untrusted',
          '--keep-logs',
          mainFile,
        ],
        { cwd: workspace, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch {
      reject(new CompilationError('COMPILER_UNAVAILABLE', 'The LaTeX compiler could not be started.'));
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      // SIGKILL: TeX ignores SIGTERM in some states and would hold the workspace.
      child.kill('SIGKILL');
      reject(new CompilationError('COMPILATION_TIMEOUT', `Compilation exceeded ${timeoutMs}ms.`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => { if (stdout.length < 200_000) stdout += chunk; });
    child.stderr?.on('data', (chunk) => { if (stderr.length < 200_000) stderr += chunk; });

    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new CompilationError(
        error?.code === 'ENOENT' ? 'COMPILER_UNAVAILABLE' : 'COMPILER_FAILED',
        error?.code === 'ENOENT'
          ? 'The LaTeX compiler is not installed on this server.'
          : 'The LaTeX compiler could not be run.',
      ));
    });

    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new CompilationError('COMPILATION_FAILED', 'The LaTeX document failed to compile.', stderr.slice(0, 1000)));
    });
  });
}

export async function listWorkspace(workspace) {
  return readdir(workspace);
}

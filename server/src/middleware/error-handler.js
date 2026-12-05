import { safeErrorDiagnostic } from '../utils/error-diagnostics.js';

export function notFoundHandler(_req, res) {
  return res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'The requested resource was not found.' },
  });
}

// Client errors raised by Express/body-parser carry a numeric status but their
// messages can echo request parsing internals, so map them to safe text.
const CLIENT_ERROR_MESSAGES = {
  'entity.parse.failed': 'The request body is not valid JSON.',
  'entity.too.large': 'The request body is too large.',
  'encoding.unsupported': 'The request body encoding is not supported.',
};

export function createErrorHandler({ logger, environment = 'development' } = {}) {
  return (error, req, res, _next) => {
    const reportedStatus = error.statusCode ?? error.status;
    const statusCode = Number.isInteger(reportedStatus) && reportedStatus >= 400 && reportedStatus < 600
      ? reportedStatus
      : 500;
    const isServerError = statusCode >= 500;
    const requestId = req.id;
    const isHttpError = error.name === 'HttpError';

    const safeDiagnostic = {
      errorName: typeof error.name === 'string' ? error.name : 'Error',
      errorCode: typeof error.code === 'string' && /^[A-Z0-9_.]+$/.test(error.code) ? error.code : undefined,
      statusCode,
      requestId,
    };
    if (isServerError) {
      // Server logs keep redacted diagnostics; the HTTP response never does.
      logger?.error({ ...safeErrorDiagnostic(error), requestId }, 'Request failed');
    } else {
      logger?.warn(safeDiagnostic, 'Request rejected');
    }

    // body-parser stores its error kind in `type`; not all such errors are SyntaxErrors.
    const parserErrorType = typeof error.type === 'string' ? error.type : undefined;

    // Codes the application authors deliberately and that are safe to return
    // even with a 5xx status: an unavailable dependency is not an internal bug,
    // and the client needs to distinguish it (e.g. to show "try later").
    const SAFE_5XX_CODES = new Set([
      'AI_PROVIDER_UNAVAILABLE',
      'AI_PROVIDER_NOT_CONFIGURED',
      'AI_TIMEOUT',
      'AI_MODEL_NOT_FOUND',
      'AI_EMBEDDING_UNAVAILABLE',
      'AI_EMBEDDING_DIMENSION_MISMATCH',
      'AI_EMBEDDING_INVALID',
      'AI_INVALID_RESPONSE',
      'AI_INVALID_STRUCTURED_OUTPUT',
      'AI_RATE_LIMITED',
      'SERVICE_UNAVAILABLE',
      'GITHUB_UNAVAILABLE',
      // Resumes: a missing TeX compiler is a deployment problem the client must
      // be able to distinguish from a bug, so its code survives.
      'COMPILER_UNAVAILABLE',
      'COMPILATION_FAILED',
      'COMPILATION_TIMEOUT',
      'RESUME_AI_UNAVAILABLE',
    ]);

    let code = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected error occurred.';
    if (isHttpError) {
      if (!isServerError) {
        code = error.code;
        message = error.message;
      } else if (statusCode === 502 || statusCode === 504 || SAFE_5XX_CODES.has(error.code)) {
        // Dependency failures keep their code; the message stays generic so no
        // internal detail can leak through this path.
        code = error.code;
      }
    } else if (!isServerError) {
      if (parserErrorType) {
        code = parserErrorType === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST';
        message = CLIENT_ERROR_MESSAGES[parserErrorType] ?? 'The request could not be processed.';
      } else {
        code = 'BAD_REQUEST';
        message = 'The request could not be processed.';
      }
    }

    const payload = { success: false, error: { code, message } };

    if (!isServerError && error.details) payload.error.details = error.details;
    if (environment !== 'production' && isServerError) {
      payload.error.stack = safeErrorDiagnostic(error).stack;
    }

    return res.status(statusCode).json(payload);
  };
}

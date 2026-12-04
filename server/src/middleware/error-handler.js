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

    let code = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected error occurred.';
    if (!isServerError) {
      if (isHttpError) {
        code = error.code;
        message = error.message;
      } else if (parserErrorType) {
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

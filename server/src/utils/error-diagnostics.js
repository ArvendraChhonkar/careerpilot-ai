// Database/client libraries can put connection URLs in error messages; strip
// any credential userinfo before the error reaches structured logs.
const URL_CREDENTIALS = /(:\/\/)[^\s/@]+@/g;

export function safeErrorDiagnostic(error) {
  if (!(error instanceof Error)) {
    return { errorName: 'UnknownError' };
  }

  const diagnostic = {
    errorName: error.name,
    message: typeof error.message === 'string' ? error.message.replace(URL_CREDENTIALS, '$1[REDACTED]@') : undefined,
  };

  if (typeof error.code === 'string') diagnostic.errorCode = error.code;
  if (typeof error.type === 'string') diagnostic.errorType = error.type;
  if (typeof error.stack === 'string') diagnostic.stack = error.stack.replace(URL_CREDENTIALS, '$1[REDACTED]@');

  return diagnostic;
}

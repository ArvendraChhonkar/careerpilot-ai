// A controlled, client-safe error. `statusCode` is exposed on the instance so
// every consumer (error middleware, Express, logging) sees the same status.
export class HttpError extends Error {
  constructor(statusCode, code, message, { details } = {}) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    // Express also reads `status`/`statusText` on thrown errors.
    this.status = statusCode;
    this.code = code;
    this.details = details;
  }
}

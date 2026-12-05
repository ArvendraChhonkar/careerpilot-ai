import { HttpError } from '../utils/http-errors.js';

// Validates one part of the request against a Zod schema. `property` names the
// request field to read and overwrite ('body', 'query', 'params'). Query
// strings are validated into `req.validatedQuery` instead of replacing
// `req.query`, which Express exposes as a read-only getter in Express 5.
export function validate(schema, property = 'body') {
  return (req, _res, next) => {
    const source = property === 'query' ? req.query : req[property];
    const result = schema.safeParse(source);
    if (!result.success) {
      const details = result.error.issues.map(({ path, message }) => ({ path: path.join('.'), message }));
      return next(new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', { details }));
    }

    if (property === 'query') {
      req.validatedQuery = result.data;
    } else {
      req[property] = result.data;
    }
    return next();
  };
}

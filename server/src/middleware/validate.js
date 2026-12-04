import { HttpError } from '../utils/http-errors.js';

export function validate(schema, property = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[property]);
    if (!result.success) {
      const details = result.error.issues.map(({ path, message }) => ({ path: path.join('.'), message }));
      return next(new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', { details }));
    }

    req[property] = result.data;
    return next();
  };
}

import { ZodError } from 'zod';
import { ApiError } from '../utils/ApiError.js';

/**
 * Middleware validate req.params, req.query và req.body bằng Zod.
 */
export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    try {
      req.validated = {};

      if (params) {
        req.validated.params = params.parse(req.params);
      }
      if (query) {
        req.validated.query = query.parse(req.query);
      }
      if (body) {
        req.validated.body = body.parse(req.body);
      }

      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const details = error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message
        }));
        next(ApiError.badRequest('Dữ liệu đầu vào không hợp lệ', details, 'VALIDATION_ERROR'));
        return;
      }
      next(error);
    }
  };
}

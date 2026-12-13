class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status; this.code = code; this.details = details;
  }
}
const E = {
  badRequest: (m, d) => new AppError(400, 'BAD_REQUEST', m, d),
  unauthenticated: (m = 'Authentication required') => new AppError(401, 'UNAUTHENTICATED', m),
  forbidden: (m = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', m),
  notFound: (m = 'Resource not found') => new AppError(404, 'NOT_FOUND', m),
  conflict: (code, m, d) => new AppError(409, code, m, d),
  validation: (d) => new AppError(422, 'VALIDATION_ERROR', 'Request validation failed', d),
  unavailable: (m = 'Service temporarily unavailable') => new AppError(503, 'SERVICE_UNAVAILABLE', m),
};
module.exports = { AppError, E };

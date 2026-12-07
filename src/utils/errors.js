'use strict';

class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    if (details) this.details = details;
  }
}

const badRequest = (msg, details) => new AppError(400, msg, details);
const unauthorized = (msg = 'Please log in to continue.') => new AppError(401, msg);
const forbidden = (msg = 'You do not have permission to do that.') => new AppError(403, msg);
const notFound = (msg = 'Not found.') => new AppError(404, msg);
const conflict = (msg) => new AppError(409, msg);

module.exports = { AppError, badRequest, unauthorized, forbidden, notFound, conflict };

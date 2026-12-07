'use strict';
const config = require('../config');
const { AppError, notFound } = require('../utils/errors');

/**
 * Logs method, URL, status and how long the request took. Uses the
 * response 'finish' event callback to measure the time.
 */
function requestLogger(req, res, next) {
  if (config.isTest) return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (req.originalUrl.startsWith('/api')) {
      console.log(`${req.method} ${req.originalUrl} → ${res.statusCode} (${ms.toFixed(1)} ms)`);
    }
  });
  next();
}

/** Wraps a validator function (body) → errors[]; responds 400 when invalid. */
function validate(validator) {
  return (req, res, next) => {
    const errors = validator(req.body || {}, req);
    if (errors.length) {
      return next(new AppError(400, errors[0], { errors }));
    }
    return next();
  };
}

function apiNotFound(req, res, next) {
  next(notFound(`No API route for ${req.method} ${req.originalUrl}`));
}

// Express recognises error handlers by their four arguments.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = err.status || err.statusCode || 500;
  if (err.type === 'entity.parse.failed') status = 400;
  if (status >= 500) console.error(err);
  const body = {
    error: status >= 500 && config.env === 'production' ? 'Something went wrong.' : err.message,
  };
  if (err.details) body.details = err.details;
  res.status(status).json(body);
}

module.exports = { requestLogger, validate, apiNotFound, errorHandler };

'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');
const { unauthorized, forbidden } = require('../utils/errors');

const COOKIE_NAME = 'hd_token';

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
}

function readToken(req) {
  const header = req.get('authorization') || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  return req.cookies ? req.cookies[COOKIE_NAME] : null;
}

/** Verifies the JWT (cookie or Bearer header) and loads the user into req.user. */
function authenticate(req, res, next) {
  const token = readToken(req);
  if (!token) return next(unauthorized());

  // jwt.verify with a callback: the classic Node.js error-first callback style.
  jwt.verify(token, config.jwtSecret, (err, payload) => {
    if (err) return next(unauthorized('Your session has expired. Please log in again.'));
    const user = db.get(
      'SELECT id, name, email, role, department, active FROM users WHERE id = ?',
      [payload.sub]
    );
    if (!user || !user.active) return next(unauthorized('Account not found or disabled.'));
    req.user = user;
    return next();
  });
}

/** Who sent this request, or null. For public routes such as logout, which never reject. */
function currentUserId(req) {
  try {
    const { sub } = jwt.verify(readToken(req) || '', config.jwtSecret);
    return db.get('SELECT id FROM users WHERE id = ?', [sub]) ? sub : null;
  } catch (_) {
    return null;
  }
}

/** Factory that returns middleware allowing only the listed roles. */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    return next();
  };
}

module.exports = { COOKIE_NAME, signToken, authenticate, currentUserId, requireRole };

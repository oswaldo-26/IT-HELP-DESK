'use strict';
const bcrypt = require('bcryptjs');
const db = require('../db');
const time = require('../utils/time');
const audit = require('./auditService');
const { badRequest, conflict, notFound, unauthorized } = require('../utils/errors');

const ROLES = ['staff', 'technician', 'head'];
const ROLE_LABELS = { staff: 'Office staff', technician: 'IT technician', head: 'IT head' };
const PUBLIC_FIELDS = 'id, name, email, role, department, active, created_at';

async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

/** Async: compares the password hash without blocking the event loop. */
async function verifyLogin(email, password) {
  const user = db.get('SELECT * FROM users WHERE email = ?', [String(email).trim()]);
  const ok = user ? await bcrypt.compare(String(password), user.password_hash) : false;
  if (!user || !ok) {
    // The typed email is not stored when it matches no account (people mistype passwords there).
    audit.tryRecord('login_failed', {
      targetId: user ? user.id : null,
      detail: user ? 'Wrong password' : 'Unknown email',
    });
    throw unauthorized('Incorrect email or password.');
  }
  if (!user.active) {
    audit.tryRecord('login_failed', { targetId: user.id, detail: 'Account is disabled' });
    throw unauthorized('This account has been disabled. Contact the IT head.');
  }
  audit.tryRecord('login', { actorId: user.id });
  const { password_hash: _, ...safe } = user;
  return safe;
}

function listUsers() {
  return db.all(`SELECT ${PUBLIC_FIELDS} FROM users ORDER BY role DESC, name`);
}

function listAssignable() {
  return db.all(
    "SELECT id, name, role FROM users WHERE role IN ('technician','head') AND active = 1 ORDER BY role DESC, name"
  );
}

function getUser(id) {
  const user = db.get(`SELECT ${PUBLIC_FIELDS} FROM users WHERE id = ?`, [id]);
  if (!user) throw notFound('User not found.');
  return user;
}

/** `actor` is the IT head adding the account; leave it out for seeded accounts (not logged). */
async function createUser({ name, email, password, role, department }, actor = null) {
  if (db.get('SELECT id FROM users WHERE email = ?', [email.trim()])) {
    throw conflict('A user with that email already exists.');
  }
  const hash = await hashPassword(password);
  const id = db.transaction(() => {
    const { lastId } = db.run(
      `INSERT INTO users (name, email, password_hash, role, department, active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [name.trim(), email.trim().toLowerCase(), hash, role, department || null, time.nowISO()]
    );
    if (actor) {
      audit.record('user_created', {
        actorId: actor.id,
        targetId: lastId,
        detail: `Role: ${ROLE_LABELS[role]}`,
      });
    }
    return lastId;
  });
  return getUser(id);
}

/** Readable list of what changed on an account, e.g. "Role: Office staff → IT technician". */
function describeChanges(before, after, passwordReset) {
  const changes = [];
  if (before.name !== after.name) changes.push(`Name: ${before.name} → ${after.name}`);
  if (before.role !== after.role) {
    changes.push(`Role: ${ROLE_LABELS[before.role]} → ${ROLE_LABELS[after.role]}`);
  }
  if ((before.department || '') !== (after.department || '')) {
    changes.push(`Department: ${before.department || 'none'} → ${after.department || 'none'}`);
  }
  if (before.active !== after.active) changes.push(after.active ? 'Account enabled' : 'Account disabled');
  if (passwordReset) changes.push('Password changed');
  return changes.join('; ');
}

async function updateUser(id, changes, actor) {
  const user = getUser(id);
  const sets = [];
  const params = [];

  if (changes.name !== undefined) {
    sets.push('name = ?');
    params.push(String(changes.name).trim());
  }
  if (changes.department !== undefined) {
    sets.push('department = ?');
    params.push(changes.department || null);
  }
  if (changes.role !== undefined) {
    if (!ROLES.includes(changes.role)) throw badRequest('Unknown role.');
    if (user.id === actor.id && changes.role !== 'head') {
      throw badRequest('You cannot remove your own IT head role.');
    }
    sets.push('role = ?');
    params.push(changes.role);
  }
  if (changes.active !== undefined) {
    if (user.id === actor.id && !changes.active) throw badRequest('You cannot disable your own account.');
    sets.push('active = ?');
    params.push(changes.active ? 1 : 0);
  }
  if (changes.password) {
    sets.push('password_hash = ?');
    params.push(await hashPassword(changes.password));
  }
  if (!sets.length) return user;

  return db.transaction(() => {
    const before = getUser(id);
    db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    const after = getUser(id);
    const detail = describeChanges(before, after, Boolean(changes.password));
    if (detail) audit.record('user_updated', { actorId: actor.id, targetId: id, detail });
    return after;
  });
}

module.exports = { ROLES, hashPassword, verifyLogin, listUsers, listAssignable, getUser, createUser, updateUser };

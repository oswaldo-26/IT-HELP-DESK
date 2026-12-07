'use strict';
const bcrypt = require('bcryptjs');
const db = require('../db');
const time = require('../utils/time');
const { badRequest, conflict, notFound, unauthorized } = require('../utils/errors');

const ROLES = ['staff', 'technician', 'head'];
const PUBLIC_FIELDS = 'id, name, email, role, department, active, created_at';

async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

/** Async: compares the password hash without blocking the event loop. */
async function verifyLogin(email, password) {
  const user = db.get('SELECT * FROM users WHERE email = ?', [String(email).trim()]);
  const ok = user ? await bcrypt.compare(String(password), user.password_hash) : false;
  if (!user || !ok) throw unauthorized('Incorrect email or password.');
  if (!user.active) throw unauthorized('This account has been disabled. Contact the IT head.');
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

async function createUser({ name, email, password, role, department }) {
  if (db.get('SELECT id FROM users WHERE email = ?', [email.trim()])) {
    throw conflict('A user with that email already exists.');
  }
  const hash = await hashPassword(password);
  const { lastId } = db.run(
    `INSERT INTO users (name, email, password_hash, role, department, active, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
    [name.trim(), email.trim().toLowerCase(), hash, role, department || null, time.nowISO()]
  );
  return getUser(lastId);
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

  db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  return getUser(id);
}

module.exports = { ROLES, hashPassword, verifyLogin, listUsers, listAssignable, getUser, createUser, updateUser };

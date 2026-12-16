'use strict';
/**
 * Audit log for the IT head: who did what, and when.
 *
 * Ticket activity is already kept in ticket_history, so it is not stored twice.
 * The audit_log table holds everything else (logins, account changes, exports)
 * and list() merges both, newest first. Entries are only ever added: there is
 * no function or API route that edits or deletes them.
 *
 * Privacy: passwords, IP addresses and unknown emails typed at login are never stored.
 */
const db = require('../db');
const time = require('../utils/time');
const { ticketCode } = require('./ticketService');
const { badRequest } = require('../utils/errors');

/** Filter value → the actions it covers. */
const ACTIONS = {
  logins: ['login', 'login_failed', 'logout'],
  accounts: ['user_created', 'user_updated'],
  reports: ['report_exported'],
};
const TYPES = ['tickets', 'technicians', ...Object.keys(ACTIONS)];
const PAGE_SIZE = 50;

function record(action, { actorId = null, targetId = null, detail = null, at } = {}) {
  db.run(
    'INSERT INTO audit_log (actor_id, action, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    [actorId, action, targetId, detail, at || time.nowISO()]
  );
}

/** For logins and exports: a problem writing the log must not block the user. */
function tryRecord(action, entry) {
  try {
    record(action, entry);
  } catch (err) {
    console.error(`[audit] Could not save "${action}":`, err);
  }
}

const EVENTS = `
  SELECT 'ticket' AS source, id, created_at, actor_id, action, ticket_id,
         NULL AS target_id, from_status, to_status, note AS detail
    FROM ticket_history
  UNION ALL
  SELECT 'audit', id, created_at, actor_id, action, NULL, target_id, NULL, NULL, detail
    FROM audit_log`;

const LIST_FROM = `FROM (${EVENTS}) e
  LEFT JOIN users actor ON actor.id = e.actor_id
  LEFT JOIN users target ON target.id = e.target_id
  LEFT JOIN tickets t ON t.id = e.ticket_id`;

function parseDate(value, name) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw badRequest(`Invalid "${name}" date.`);
  return date.toISOString();
}

/**
 * filters: q (search action, people, ticket reference/title, or detail), type (see TYPES),
 *          user (id: did it, or had it done to their account),
 *          from (inclusive) / to (exclusive) ISO times, page (from 1)
 */
function list(filters = {}) {
  const where = [];
  const params = [];

  if (filters.q && String(filters.q).trim()) {
    const query = `%${String(filters.q).trim()}%`;
    where.push(`(
      e.action LIKE ? OR COALESCE(e.detail, '') LIKE ?
      OR COALESCE(actor.name, '') LIKE ? OR COALESCE(actor.email, '') LIKE ?
      OR COALESCE(target.name, '') LIKE ? OR COALESCE(target.email, '') LIKE ?
      OR COALESCE(t.title, '') LIKE ?
      OR ('HD-' || printf('%05d', e.ticket_id)) LIKE ?
    )`);
    params.push(...Array(8).fill(query));
  }

  if (filters.type) {
    if (!TYPES.includes(filters.type)) throw badRequest('Unknown activity type.');
    if (filters.type === 'tickets') {
      where.push("e.source = 'ticket'");
    } else if (filters.type === 'technicians') {
      where.push("e.source = 'ticket' AND actor.role = 'technician'");
    } else {
      const actions = ACTIONS[filters.type];
      where.push(`e.source = 'audit' AND e.action IN (${actions.map(() => '?').join(',')})`);
      params.push(...actions);
    }
  }
  if (filters.user) {
    const id = Number(filters.user);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid user.');
    where.push('(e.actor_id = ? OR e.target_id = ?)');
    params.push(id, id);
  }
  if (filters.from) {
    where.push('e.created_at >= ?');
    params.push(parseDate(filters.from, 'from'));
  }
  if (filters.to) {
    where.push('e.created_at < ?');
    params.push(parseDate(filters.to, 'to'));
  }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { total } = db.get(`SELECT COUNT(*) AS total ${LIST_FROM} ${clause}`, params);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(Number(filters.page)) || 1), pages);

  const entries = db
    .all(
      `SELECT e.*, actor.name AS actor_name, actor.role AS actor_role,
              target.name AS target_name, target.email AS target_email, t.title AS ticket_title
         ${LIST_FROM}
         ${clause}
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT ? OFFSET ?`,
      [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE]
    )
    .map((e) => ({ ...e, ticket_code: e.ticket_id ? ticketCode(e.ticket_id) : null }));

  return { entries, total, page, pages };
}

module.exports = { TYPES, record, tryRecord, list };

'use strict';
/**
 * Ticket business rules: creation, assignment, status workflow, comments and
 * response/resolution timestamps. Every change is written to ticket_history.
 */
const db = require('../db');
const sla = require('../utils/sla');
const time = require('../utils/time');
const notifier = require('./notifier');
const { badRequest, forbidden, notFound, conflict } = require('../utils/errors');

const STATUSES = ['open', 'assigned', 'in_progress', 'on_hold', 'resolved', 'closed'];
const ACTIVE_STATUSES = ['open', 'assigned', 'in_progress', 'on_hold'];
const CATEGORIES = [
  'Hardware',
  'Software',
  'Network / Internet',
  'Email',
  'Printer',
  'Account / Access',
  'Other',
];
const IT_ROLES = ['technician', 'head'];

/** Allowed status moves. "assigned" is reached only through assignment. */
const TRANSITIONS = {
  open: ['in_progress', 'on_hold', 'resolved', 'closed'],
  assigned: ['in_progress', 'on_hold', 'resolved', 'closed'],
  in_progress: ['on_hold', 'resolved'],
  on_hold: ['in_progress', 'resolved'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};

const STATUS_LABELS = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  resolved: 'Resolved',
  closed: 'Closed',
};

const isIT = (user) => IT_ROLES.includes(user.role);
const ticketCode = (id) => `HD-${String(id).padStart(5, '0')}`;

const BASE_SELECT = `
  SELECT t.*,
         r.name  AS requester_name,  r.email AS requester_email, r.department AS requester_department,
         a.name  AS assignee_name,   a.email AS assignee_email, a.role AS assignee_role
    FROM tickets t
    JOIN users r ON r.id = t.requester_id
    LEFT JOIN users a ON a.id = t.assignee_id`;

function addHistory(ticketId, actorId, action, { from = null, to = null, note = null, at } = {}) {
  db.run(
    `INSERT INTO ticket_history (ticket_id, actor_id, action, from_status, to_status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [ticketId, actorId, action, from, to, note, at || time.nowISO()]
  );
}

/** Adds computed fields (code, SLA state, formatted durations) to a ticket row. */
function decorate(row, now = new Date()) {
  const state = sla.evaluate(row, now);
  return {
    ...row,
    code: ticketCode(row.id),
    status_label: STATUS_LABELS[row.status],
    age_minutes: time.diffMinutes(row.created_at, row.closed_at || row.resolved_at || now),
    sla: {
      ...state,
      responseText: time.formatDuration(state.responseMinutes),
      resolutionText: time.formatDuration(state.resolutionMinutes),
      responseOverdueText: time.formatDuration(state.responseOverdueMinutes),
      resolutionOverdueText: time.formatDuration(state.resolutionOverdueMinutes),
      responseRemainingText: time.formatDuration(state.responseRemainingMinutes),
      resolutionRemainingText: time.formatDuration(state.resolutionRemainingMinutes),
    },
  };
}

function findRaw(id) {
  return db.get(`${BASE_SELECT} WHERE t.id = ?`, [id]);
}

function canView(ticket, user) {
  return isIT(user) || ticket.requester_id === user.id;
}

function loadVisible(id, user) {
  const ticket = findRaw(id);
  if (!ticket || !canView(ticket, user)) throw notFound('Ticket not found.');
  return ticket;
}

function getHistory(ticketId) {
  return db.all(
    `SELECT h.*, u.name AS actor_name, u.role AS actor_role
       FROM ticket_history h
       LEFT JOIN users u ON u.id = h.actor_id
      WHERE h.ticket_id = ?
      ORDER BY h.created_at ASC, h.id ASC`,
    [ticketId]
  );
}

function getTicket(id, user, now = new Date()) {
  const ticket = loadVisible(id, user);
  return { ...decorate(ticket, now), history: getHistory(ticket.id) };
}

/**
 * List tickets visible to `user`.
 * filters: status (csv | "active"), priority, category, assignee ("me" | "unassigned" | id),
 *          q (search), overdue ("true"), limit
 */
function listTickets(filters = {}, user, now = new Date()) {
  const where = [];
  const params = [];

  if (!isIT(user) || filters.mine === 'true') {
    where.push('t.requester_id = ?');
    params.push(user.id);
  }

  if (filters.status) {
    const list =
      filters.status === 'active'
        ? ACTIVE_STATUSES
        : String(filters.status)
            .split(',')
            .filter((s) => STATUSES.includes(s));
    if (list.length) {
      where.push(`t.status IN (${list.map(() => '?').join(',')})`);
      params.push(...list);
    }
  }
  if (filters.priority && sla.PRIORITIES.includes(filters.priority)) {
    where.push('t.priority = ?');
    params.push(filters.priority);
  }
  if (filters.category && CATEGORIES.includes(filters.category)) {
    where.push('t.category = ?');
    params.push(filters.category);
  }
  if (filters.assignee === 'me') {
    where.push('t.assignee_id = ?');
    params.push(user.id);
  } else if (filters.assignee === 'unassigned') {
    where.push('t.assignee_id IS NULL');
  } else if (filters.assignee && /^\d+$/.test(filters.assignee)) {
    where.push('t.assignee_id = ?');
    params.push(Number(filters.assignee));
  }
  if (filters.q) {
    const q = String(filters.q).trim();
    const idMatch = q.match(/^(?:HD-)?0*(\d+)$/i);
    if (idMatch) {
      where.push('(t.id = ? OR t.title LIKE ?)');
      params.push(Number(idMatch[1]), `%${q}%`);
    } else {
      where.push('(t.title LIKE ? OR t.description LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
  }

  const sql = `${BASE_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
               ORDER BY t.created_at DESC`;
  let rows = db.all(sql, params).map((r) => decorate(r, now));
  if (filters.overdue === 'true') rows = rows.filter((r) => r.sla.isOverdueNow);
  const limit = Math.min(Number(filters.limit) || 500, 1000);
  return rows.slice(0, limit);
}

function createTicket(input, user, at = time.nowISO()) {
  const { responseDueAt, resolutionDueAt } = sla.computeDueDates(at, input.priority);
  const id = db.transaction(() => {
    const { lastId } = db.run(
      `INSERT INTO tickets (title, description, category, priority, status, requester_id,
                            created_at, updated_at, response_due_at, resolution_due_at)
       VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
      [
        input.title.trim(),
        input.description.trim(),
        input.category,
        input.priority,
        user.id,
        at,
        at,
        responseDueAt,
        resolutionDueAt,
      ]
    );
    addHistory(lastId, user.id, 'created', { to: 'open', note: `Priority: ${input.priority}`, at });
    return lastId;
  });
  const ticket = decorate(findRaw(id));
  notifier.emit('ticket:created', ticket);
  return ticket;
}

function assignTicket(id, assigneeId, actor, at = time.nowISO()) {
  const ticket = loadVisible(id, actor);
  if (!isIT(actor)) throw forbidden('Only IT staff can assign tickets.');
  if (ticket.status === 'resolved' || ticket.status === 'closed') {
    throw conflict('Resolved or closed tickets cannot be reassigned.');
  }

  const assignee = db.get('SELECT id, name, role, active FROM users WHERE id = ?', [assigneeId]);
  if (!assignee || !assignee.active || !isIT(assignee)) {
    throw badRequest('Tickets can only be assigned to an active technician or IT head.');
  }
  if (actor.role === 'technician') {
    const takingUnassigned = assignee.id === actor.id && !ticket.assignee_id;
    if (!takingUnassigned) {
      throw forbidden('Technicians can only take unassigned tickets. Ask the IT head to reassign.');
    }
  }
  if (ticket.assignee_id === assignee.id) return getTicket(id, actor);

  const newStatus = ticket.status === 'open' ? 'assigned' : ticket.status;
  db.transaction(() => {
    db.run(
      `UPDATE tickets SET assignee_id = ?, status = ?, assigned_at = COALESCE(assigned_at, ?),
                          updated_at = ? WHERE id = ?`,
      [assignee.id, newStatus, at, at, id]
    );
    const note = ticket.assignee_name
      ? `Reassigned from ${ticket.assignee_name} to ${assignee.name}`
      : `Assigned to ${assignee.name}`;
    addHistory(id, actor.id, 'assigned', { from: ticket.status, to: newStatus, note, at });
  });

  const updated = getTicket(id, actor);
  notifier.emit('ticket:assigned', updated, assignee);
  return updated;
}

/** Can `user` move `ticket` to status `to`? Returns an error message or null. */
function statusPermissionError(ticket, to, user) {
  const allowed = TRANSITIONS[ticket.status] || [];
  if (!allowed.includes(to)) {
    return `Cannot change status from ${STATUS_LABELS[ticket.status]} to ${STATUS_LABELS[to] || to}.`;
  }

  if (user.role === 'head') return null;
  if (user.role === 'technician' && ticket.assignee_id === user.id) return null;

  // Requester actions: cancel an unworked ticket, confirm or reopen a resolved one.
  if (ticket.requester_id === user.id) {
    const cancel = ['open', 'assigned'].includes(ticket.status) && to === 'closed';
    const confirmOrReopen = ticket.status === 'resolved' && ['closed', 'in_progress'].includes(to);
    if (cancel || confirmOrReopen) return null;
  }

  if (user.role === 'technician') return 'Only the assigned technician can update this ticket.';
  return 'You can only cancel, confirm or reopen your own tickets.';
}

function changeStatus(id, to, note, actor, at = time.nowISO()) {
  const ticket = loadVisible(id, actor);
  if (!STATUSES.includes(to)) throw badRequest('Unknown status.');

  const error = statusPermissionError(ticket, to, actor);
  if (error) {
    // Invalid workflow move → 409 Conflict; valid move but wrong person → 403 Forbidden.
    throw TRANSITIONS[ticket.status].includes(to) ? forbidden(error) : conflict(error);
  }

  const working = ['in_progress', 'on_hold', 'resolved'].includes(to);
  const reopening = ticket.status === 'resolved' && to === 'in_progress';
  if (working && !reopening && !ticket.assignee_id) {
    throw conflict('Assign the ticket to a technician before working on it.');
  }
  if (to === 'resolved' && !note) throw badRequest('Please describe how the issue was resolved.');
  if (reopening && !note) throw badRequest('Please explain why the ticket is being reopened.');

  const actingAsIT = isIT(actor) && (actor.role === 'head' || ticket.assignee_id === actor.id);
  const sets = ['status = ?', 'updated_at = ?'];
  const params = [to, at];

  if (actingAsIT && !ticket.first_response_at) {
    sets.push('first_response_at = ?');
    params.push(at);
  }
  if (to === 'resolved') {
    sets.push('resolved_at = ?');
    params.push(at);
  }
  if (reopening) sets.push('resolved_at = NULL', 'closed_at = NULL');
  if (to === 'closed') {
    sets.push('closed_at = ?');
    params.push(at);
  }

  db.transaction(() => {
    db.run(`UPDATE tickets SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    addHistory(id, actor.id, reopening ? 'reopened' : 'status_change', {
      from: ticket.status,
      to,
      note: note || null,
      at,
    });
  });

  const updated = getTicket(id, actor);
  notifier.emit('ticket:status', updated, ticket.status, to);
  return updated;
}

function addComment(id, note, actor, at = time.nowISO()) {
  const ticket = loadVisible(id, actor);
  if (ticket.status === 'closed') throw conflict('This ticket is closed.');

  const actingAsIT = isIT(actor) && ticket.requester_id !== actor.id;
  db.transaction(() => {
    if (actingAsIT && !ticket.first_response_at) {
      db.run('UPDATE tickets SET first_response_at = ?, updated_at = ? WHERE id = ?', [at, at, id]);
    } else {
      db.run('UPDATE tickets SET updated_at = ? WHERE id = ?', [at, id]);
    }
    addHistory(id, actor.id, 'comment', { note, at });
  });
  return getTicket(id, actor);
}

function changePriority(id, priority, actor, at = time.nowISO()) {
  const ticket = loadVisible(id, actor);
  if (actor.role !== 'head') throw forbidden('Only the IT head can change priority.');
  if (!sla.PRIORITIES.includes(priority)) throw badRequest('Unknown priority.');
  if (!ACTIVE_STATUSES.includes(ticket.status)) throw conflict('Ticket is no longer active.');
  if (ticket.priority === priority) return getTicket(id, actor);

  // SLA targets are measured from creation, so recompute both due dates.
  const due = sla.computeDueDates(ticket.created_at, priority);
  db.transaction(() => {
    db.run(
      `UPDATE tickets SET priority = ?, response_due_at = ?, resolution_due_at = ?, updated_at = ?
        WHERE id = ?`,
      [priority, due.responseDueAt, due.resolutionDueAt, at, id]
    );
    addHistory(id, actor.id, 'priority_change', {
      note: `Priority changed from ${ticket.priority} to ${priority}`,
      at,
    });
  });
  return getTicket(id, actor);
}

module.exports = {
  STATUSES,
  ACTIVE_STATUSES,
  STATUS_LABELS,
  CATEGORIES,
  TRANSITIONS,
  ticketCode,
  decorate,
  addHistory,
  listTickets,
  getTicket,
  createTicket,
  assignTicket,
  changeStatus,
  addComment,
  changePriority,
};

'use strict';
/**
 * Dashboard statistics and the overdue-ticket report.
 */
const db = require('../db');
const config = require('../config');
const time = require('../utils/time');
const sla = require('../utils/sla');
const tickets = require('./ticketService');

const PRIORITY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1 };

function average(values) {
  const list = values.filter((v) => v !== null && v !== undefined);
  if (!list.length) return null;
  return Math.round(list.reduce((sum, v) => sum + v, 0) / list.length);
}

function percent(part, total) {
  return total ? Math.round((part / total) * 1000) / 10 : null;
}

function allDecorated(now) {
  const rows = db.all(
    `SELECT t.*, r.name AS requester_name, a.name AS assignee_name
       FROM tickets t
       JOIN users r ON r.id = t.requester_id
       LEFT JOIN users a ON a.id = t.assignee_id`
  );
  return rows.map((r) => tickets.decorate(r, now));
}

/** Response & resolution compliance for a set of decorated tickets. */
function compliance(list) {
  const responseDecided = list.filter((t) => t.first_response_at || t.sla.responseBreached);
  const responseMet = responseDecided.filter((t) => !t.sla.responseBreached);
  const resolutionDecided = list.filter((t) => t.resolved_at || t.sla.resolutionBreached);
  const resolutionMet = resolutionDecided.filter((t) => !t.sla.resolutionBreached);
  return {
    responseRate: percent(responseMet.length, responseDecided.length),
    resolutionRate: percent(resolutionMet.length, resolutionDecided.length),
  };
}

function summary(now = new Date()) {
  const list = allDecorated(now);
  const active = list.filter((t) => tickets.ACTIVE_STATUSES.includes(t.status));

  const byStatus = Object.fromEntries(tickets.STATUSES.map((s) => [s, 0]));
  const byCategory = {};
  list.forEach((t) => {
    byStatus[t.status] += 1;
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
  });

  const byPriority = sla.PRIORITIES.slice()
    .reverse()
    .map((p) => {
      const group = list.filter((t) => t.priority === p);
      const target = sla.policyFor(p);
      return {
        priority: p,
        total: group.length,
        active: group.filter((t) => tickets.ACTIVE_STATUSES.includes(t.status)).length,
        avgResponseMinutes: average(group.map((t) => t.sla.responseMinutes)),
        avgResolutionMinutes: average(group.map((t) => t.sla.resolutionMinutes)),
        targetResponseMinutes: target.response,
        targetResolutionMinutes: target.resolution,
        ...compliance(group),
      };
    });

  // Tickets created vs resolved per day (office time zone) for the last 14 days.
  const tz = config.businessHours.tzOffsetMinutes;
  const days = time.lastNDays(14, now, tz);
  const created = Object.fromEntries(days.map((d) => [d, 0]));
  const resolved = Object.fromEntries(days.map((d) => [d, 0]));
  list.forEach((t) => {
    const c = time.localDateKey(t.created_at, tz);
    if (c in created) created[c] += 1;
    if (t.resolved_at) {
      const r = time.localDateKey(t.resolved_at, tz);
      if (r in resolved) resolved[r] += 1;
    }
  });

  const itUsers = db.all(
    "SELECT id, name, role FROM users WHERE role IN ('technician','head') AND active = 1 ORDER BY name"
  );
  const technicians = itUsers.map((u) => {
    const mine = list.filter((t) => t.assignee_id === u.id);
    return {
      id: u.id,
      name: u.name,
      role: u.role,
      activeAssigned: mine.filter((t) => tickets.ACTIVE_STATUSES.includes(t.status)).length,
      resolved: mine.filter((t) => t.resolved_at).length,
      overdueNow: mine.filter((t) => t.sla.isOverdueNow).length,
      avgResponseMinutes: average(mine.map((t) => t.sla.responseMinutes)),
      avgResolutionMinutes: average(mine.map((t) => t.sla.resolutionMinutes)),
      ...compliance(mine),
    };
  });

  return {
    generatedAt: time.toISO(now),
    slaMode: config.slaMode,
    totals: {
      all: list.length,
      active: active.length,
      unassigned: active.filter((t) => !t.assignee_id).length,
      overdueNow: active.filter((t) => t.sla.isOverdueNow).length,
      resolvedToday: list.filter(
        (t) => t.resolved_at && time.localDateKey(t.resolved_at, tz) === time.localDateKey(now, tz)
      ).length,
      avgResponseMinutes: average(list.map((t) => t.sla.responseMinutes)),
      avgResolutionMinutes: average(list.map((t) => t.sla.resolutionMinutes)),
      ...compliance(list),
    },
    byStatus,
    byCategory,
    byPriority,
    daily: { days, created: days.map((d) => created[d]), resolved: days.map((d) => resolved[d]) },
    technicians,
  };
}

/** Active tickets that are past their response or resolution due date. */
function overdue(now = new Date()) {
  return allDecorated(now)
    .filter((t) => tickets.ACTIVE_STATUSES.includes(t.status) && t.sla.isOverdueNow)
    .map((t) => {
      const responseLate = !t.first_response_at && t.sla.responseBreached;
      const resolutionLate = t.sla.resolutionBreached;
      const overdueMinutes = Math.max(
        responseLate ? t.sla.responseOverdueMinutes : 0,
        resolutionLate ? t.sla.resolutionOverdueMinutes : 0
      );
      return {
        id: t.id,
        code: t.code,
        title: t.title,
        category: t.category,
        priority: t.priority,
        status: t.status,
        status_label: t.status_label,
        requester_name: t.requester_name,
        assignee_name: t.assignee_name || null,
        created_at: t.created_at,
        response_due_at: t.response_due_at,
        resolution_due_at: t.resolution_due_at,
        breaches: [responseLate && 'response', resolutionLate && 'resolution'].filter(Boolean),
        overdueMinutes,
        overdueText: time.formatDuration(overdueMinutes),
        ageText: time.formatDuration(t.age_minutes),
      };
    })
    .sort(
      (a, b) =>
        PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority] || b.overdueMinutes - a.overdueMinutes
    );
}

function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  // Prevent spreadsheet formula injection and escape quotes.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function overdueCsv(rows) {
  const header = [
    'Ticket',
    'Title',
    'Category',
    'Priority',
    'Status',
    'Requester',
    'Assignee',
    'Created (UTC)',
    'Response due (UTC)',
    'Resolution due (UTC)',
    'Breached',
    'Overdue by',
    'Overdue minutes',
  ];
  const lines = rows.map((r) =>
    [
      r.code,
      r.title,
      r.category,
      r.priority,
      r.status_label,
      r.requester_name,
      r.assignee_name || 'Unassigned',
      r.created_at,
      r.response_due_at,
      r.resolution_due_at,
      r.breaches.join(' + '),
      r.overdueText,
      r.overdueMinutes,
    ]
      .map(csvCell)
      .join(',')
  );
  return [header.join(','), ...lines].join('\r\n');
}

module.exports = { summary, overdue, overdueCsv };

'use strict';
/**
 * Service-level targets per priority and the functions that turn them into
 * due dates, elapsed times and breach flags.
 */
const config = require('../config');
const time = require('./time');
const holidays = require('../services/holidayService');

/** Targets in minutes of a 24/7 calendar clock. */
const CALENDAR_POLICY = {
  critical: { response: 60, resolution: 4 * 60 }, //  1h /  4h
  high: { response: 4 * 60, resolution: 24 * 60 }, //  4h /  1 day
  medium: { response: 8 * 60, resolution: 3 * 24 * 60 }, //  8h /  3 days
  low: { response: 24 * 60, resolution: 5 * 24 * 60 }, // 24h /  5 days
};

/** Targets in minutes of business time (9-hour office day by default). */
const BUSINESS_POLICY = {
  critical: { response: 60, resolution: 4 * 60 }, // 1h / 4 business hours
  high: { response: 2 * 60, resolution: 9 * 60 }, // 2h / 1 business day
  medium: { response: 4 * 60, resolution: 3 * 9 * 60 }, // 4h / 3 business days
  low: { response: 9 * 60, resolution: 5 * 9 * 60 }, // 1 / 5 business days
};

const PRIORITIES = ['low', 'medium', 'high', 'critical'];

function settings(overrides = {}) {
  return {
    mode: overrides.mode || config.slaMode,
    business: overrides.business || { ...config.businessHours, holidays: holidays.dates() },
  };
}

function policyFor(priority, opts) {
  const { mode } = settings(opts);
  const table = mode === 'business' ? BUSINESS_POLICY : CALENDAR_POLICY;
  const p = table[priority];
  if (!p) throw new RangeError(`Unknown priority: ${priority}`);
  return p;
}

function addSlaMinutes(start, minutes, opts) {
  const { mode, business } = settings(opts);
  return mode === 'business'
    ? time.addBusinessMinutes(start, minutes, business)
    : time.addMinutes(start, minutes);
}

/** Minutes elapsed on the SLA clock between two instants. */
function elapsedMinutes(start, end, opts) {
  const { mode, business } = settings(opts);
  return mode === 'business'
    ? time.businessMinutesBetween(start, end, business)
    : Math.max(0, time.diffMinutes(start, end));
}

/** Due dates for a ticket created at `createdAt` with the given priority. */
function computeDueDates(createdAt, priority, opts) {
  const p = policyFor(priority, opts);
  return {
    responseDueAt: time.toISO(addSlaMinutes(createdAt, p.response, opts)),
    resolutionDueAt: time.toISO(addSlaMinutes(createdAt, p.resolution, opts)),
  };
}

/**
 * Full SLA picture of a ticket at time `now`.
 *  - responseMinutes / resolutionMinutes: actual elapsed SLA time (null if not reached yet)
 *  - *Breached: target missed (either already late, or still open past the due date)
 *  - *OverdueMinutes: how late it is/was (0 when on time)
 *  - *RemainingMinutes: time left before the due date (only while still pending)
 */
function evaluate(ticket, now = new Date(), opts) {
  const nowDate = time.toDate(now);
  const created = ticket.created_at;
  const isClosedOut = ticket.status === 'resolved' || ticket.status === 'closed';

  const responseAt = ticket.first_response_at;
  const responseDue = time.toDate(ticket.response_due_at);
  const responseMinutes = responseAt ? elapsedMinutes(created, responseAt, opts) : null;
  const responseCheck = responseAt ? time.toDate(responseAt) : nowDate;
  const responsePending = !responseAt && !isClosedOut;
  const responseBreached = responseAt
    ? responseCheck > responseDue
    : responsePending && nowDate > responseDue;

  const resolvedAt = ticket.resolved_at;
  const resolutionDue = time.toDate(ticket.resolution_due_at);
  const resolutionMinutes = resolvedAt ? elapsedMinutes(created, resolvedAt, opts) : null;
  const resolutionCheck = resolvedAt ? time.toDate(resolvedAt) : nowDate;
  const resolutionPending = !resolvedAt && ticket.status !== 'closed';
  const resolutionBreached = resolvedAt
    ? resolutionCheck > resolutionDue
    : resolutionPending && nowDate > resolutionDue;

  return {
    responseMinutes,
    resolutionMinutes,
    responseBreached,
    resolutionBreached,
    responseOverdueMinutes: responseBreached ? elapsedMinutes(responseDue, responseCheck, opts) : 0,
    resolutionOverdueMinutes: resolutionBreached
      ? elapsedMinutes(resolutionDue, resolutionCheck, opts)
      : 0,
    responseRemainingMinutes:
      responsePending && !responseBreached ? elapsedMinutes(nowDate, responseDue, opts) : null,
    resolutionRemainingMinutes:
      resolutionPending && !resolutionBreached ? elapsedMinutes(nowDate, resolutionDue, opts) : null,
    isOverdueNow: (responsePending && responseBreached) || (resolutionPending && resolutionBreached),
  };
}

module.exports = {
  PRIORITIES,
  CALENDAR_POLICY,
  BUSINESS_POLICY,
  policyFor,
  computeDueDates,
  elapsedMinutes,
  evaluate,
};

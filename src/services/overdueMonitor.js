'use strict';
/**
 * Background job: every few minutes, find tickets that have just crossed an
 * SLA due date, log an "sla_breach" entry in their history (once per breach
 * type) and emit a 'ticket:overdue' event for listeners.
 */
const db = require('../db');
const config = require('../config');
const time = require('../utils/time');
const notifier = require('./notifier');
const reports = require('./reportService');
const { addHistory } = require('./ticketService');

/** Runs one scan. Returns the list of newly flagged breaches. */
function scanOnce(now = new Date()) {
  const flagged = [];
  reports.overdue(now).forEach((ticket) => {
    ticket.breaches.forEach((kind) => {
      const already = db.get(
        "SELECT id FROM ticket_history WHERE ticket_id = ? AND action = 'sla_breach' AND note LIKE ?",
        [ticket.id, `${kind === 'response' ? 'Response' : 'Resolution'}%`]
      );
      if (already) return;
      const due = kind === 'response' ? ticket.response_due_at : ticket.resolution_due_at;
      addHistory(ticket.id, null, 'sla_breach', {
        note: `${kind === 'response' ? 'Response' : 'Resolution'} target missed (was due ${time.formatLocal(
          due,
          config.businessHours.tzOffsetMinutes
        )})`,
        at: now.toISOString(),
      });
      flagged.push({ ticket, kind });
      notifier.emit('ticket:overdue', ticket, kind);
    });
  });
  return flagged;
}

/**
 * Starts the periodic scan. `onError` is an optional callback.
 * Returns a stop() function.
 */
function start(intervalMs, onError = (err) => console.error('[overdue-monitor]', err)) {
  if (!intervalMs) return () => {};
  const tick = () => {
    try {
      scanOnce(new Date());
    } catch (err) {
      onError(err);
    }
  };
  setTimeout(tick, 2_000).unref(); // first scan shortly after start-up
  const handle = setInterval(tick, intervalMs);
  handle.unref();
  return () => clearInterval(handle);
}

module.exports = { scanOnce, start };

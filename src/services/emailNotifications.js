'use strict';
/**
 * E-mails a technician when a ticket is assigned to them (callback on the
 * 'ticket:assigned' event). It is sent with Gmail, or EmailJS as a backup (see mailer.js).
 * Sending happens in the background: if e-mail is slow or fails, the assignment
 * still succeeds and the error is only logged.
 */
const config = require('../config');
const time = require('../utils/time');
const notifier = require('./notifier');
const mailer = require('./mailer');

// Demo addresses such as tech1@helpdesk.local cannot receive mail; skip them
// instead of letting them bounce.
const UNREACHABLE = /@[^@]+\.(local|localhost|test|example|invalid)$/i;

const oneLine = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

function officeTime(iso) {
  return iso ? time.formatLocal(iso, config.businessHours.tzOffsetMinutes) : '—';
}

/** The e-mail for a newly assigned ticket (a ticket as returned by getTicket). */
function assignmentEmail(ticket) {
  const priority = ticket.priority.charAt(0).toUpperCase() + ticket.priority.slice(1);
  const requester = ticket.requester_department
    ? `${ticket.requester_name} (${ticket.requester_department})`
    : ticket.requester_name;
  return {
    to: ticket.assignee_email,
    subject: oneLine(`[${ticket.code}] Assigned to you: ${ticket.title} (${priority})`),
    text: [
      `Hi ${ticket.assignee_name},`,
      '',
      `Ticket ${ticket.code} has been assigned to you.`,
      '',
      `Title:        ${oneLine(ticket.title)}`,
      `Priority:     ${priority}`,
      `Category:     ${ticket.category}`,
      `Requested by: ${requester}`,
      `Respond by:   ${officeTime(ticket.response_due_at)}`,
      `Resolve by:   ${officeTime(ticket.resolution_due_at)}`,
      '',
      'Details:',
      ticket.description,
      '',
      `Open the ticket: ${config.appUrl}/ticket?id=${ticket.id}`,
      '',
      'This is an automatic message from the IT Help Desk.',
    ].join('\n'),
  };
}

/** Why this assignment gets no e-mail, or null if it should get one. */
function skipReason(ticket) {
  if (!mailer.isConfigured()) return 'no e-mail service is set up';
  if (!ticket.assignee_email) return 'the ticket has no assignee e-mail';
  if (UNREACHABLE.test(ticket.assignee_email)) return `${ticket.assignee_email} is a sample address`;
  // A technician who takes a ticket themselves already knows about it.
  const assigned = (ticket.history || []).filter((h) => h.action === 'assigned');
  const last = assigned[assigned.length - 1];
  if (last && last.actor_id === ticket.assignee_id) return 'the technician assigned it to themselves';
  return null;
}

/** Sends the assignment e-mail. Never throws; resolves to 'sent', 'skipped' or 'failed'. */
async function notifyAssignment(ticket) {
  const reason = skipReason(ticket);
  if (reason) {
    console.log(`[email] ${ticket.code}: no e-mail, ${reason}`);
    return 'skipped';
  }
  try {
    const via = await mailer.send(assignmentEmail(ticket));
    console.log(`[email] ${ticket.code}: assignment e-mail sent to ${ticket.assignee_email} (via ${via})`);
    return 'sent';
  } catch (err) {
    console.error(`[email] ${ticket.code}: could not send to ${ticket.assignee_email}: ${err.message}`);
    return 'failed';
  }
}

/** Start e-mailing on assignments. Returns false (and does nothing) if no e-mail service is set up. */
function register() {
  if (!mailer.isConfigured()) {
    console.log('[email] Off: set up Gmail or EmailJS in .env to e-mail technicians.');
    return false;
  }
  notifier.on('ticket:assigned', (ticket) => {
    notifyAssignment(ticket);
  });
  console.log(`[email] Technicians are e-mailed when a ticket is assigned (${mailer.services().join(', then ')}).`);
  return true;
}

module.exports = { assignmentEmail, notifyAssignment, register };

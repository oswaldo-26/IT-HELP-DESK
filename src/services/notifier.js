'use strict';
/**
 * A tiny event bus. Other modules subscribe with callbacks, e.g.
 *
 *   notifier.on('ticket:created', (ticket) => sendEmail(ticket));
 *
 * Out of the box server.js only logs the events; plug in e-mail, SMS or a
 * chat webhook here later without touching the ticket logic.
 */
const { EventEmitter } = require('events');

const notifier = new EventEmitter();
notifier.setMaxListeners(20);

module.exports = notifier;

'use strict';
/**
 * REST API routes, all mounted under /api.
 *
 *  POST   /api/auth/login              log in (sets httpOnly cookie, also returns token)
 *  POST   /api/auth/logout             log out
 *  GET    /api/auth/me                 current user
 *
 *  GET    /api/meta                    categories, priorities, statuses, SLA targets
 *  GET    /api/holidays                public holidays skipped by the business SLA clock
 *  GET    /api/tickets                 list (filters: status, priority, category, assignee, q, overdue, mine)
 *  POST   /api/tickets                 submit a ticket
 *  GET    /api/tickets/:id             ticket + status history
 *  PATCH  /api/tickets/:id/assign      assign / reassign       (technician: self only, head: anyone)
 *  PATCH  /api/tickets/:id/status      change status
 *  PATCH  /api/tickets/:id/priority    change priority         (head)
 *  POST   /api/tickets/:id/comments    add a comment
 *  POST   /api/tickets/:id/contact-technician  e-mail assignee (head)
 *
 *  GET    /api/users/assignable        technicians + heads     (IT)
 *  GET    /api/users                   all users               (head)
 *  POST   /api/users                   create user             (head)
 *  PATCH  /api/users/:id               update / disable user   (head)
 *
 *  GET    /api/reports/summary         dashboard statistics    (IT)
 *  GET    /api/reports/overdue         overdue tickets (?format=csv) (IT)
 *
 *  GET    /api/audit                   audit log (filters: type, user, from, to, page) (head)
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const v = require('../validators');
const { validate } = require('../middleware/common');
const { authenticate, currentUserId, requireRole, signToken, COOKIE_NAME } = require('../middleware/auth');
const tickets = require('../services/ticketService');
const users = require('../services/userService');
const reports = require('../services/reportService');
const holidays = require('../services/holidayService');
const audit = require('../services/auditService');
const mailer = require('../services/mailer');
const sla = require('../utils/sla');
const { badRequest, conflict } = require('../utils/errors');

const router = express.Router();

function parseId(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid id.');
  return id;
}

/* ---------------------------- Auth ---------------------------- */

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait 15 minutes and try again.' },
});

router.post('/auth/login', loginLimiter, validate(v.login), async (req, res) => {
  const user = await users.verifyLogin(req.body.email, req.body.password);
  const token = signToken(user);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: 8 * 60 * 60 * 1000,
  });
  res.json({ user, token });
});

router.post('/auth/logout', (req, res) => {
  const actorId = currentUserId(req);
  if (actorId) audit.tryRecord('logout', { actorId });
  res.clearCookie(COOKIE_NAME);
  res.json({ ok: true });
});

router.get('/auth/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

/* ---------------------------- Meta ---------------------------- */

router.get('/meta', authenticate, (req, res) => {
  res.json({
    categories: tickets.CATEGORIES,
    priorities: sla.PRIORITIES,
    statuses: tickets.STATUSES.map((s) => ({ value: s, label: tickets.STATUS_LABELS[s] })),
    transitions: tickets.TRANSITIONS,
    slaMode: config.slaMode,
    slaTargets: Object.fromEntries(sla.PRIORITIES.map((p) => [p, sla.policyFor(p)])),
    businessHours: config.businessHours,
  });
});

router.get('/holidays', authenticate, (req, res) => {
  res.json(holidays.status());
});

/* --------------------------- Tickets --------------------------- */

router.get('/tickets', authenticate, (req, res) => {
  res.json({ tickets: tickets.listTickets(req.query, req.user) });
});

router.post('/tickets', authenticate, requireRole('staff'), validate(v.newTicket), (req, res) => {
  const ticket = tickets.createTicket(req.body, req.user);
  res.status(201).json({ ticket });
});

router.get('/tickets/:id', authenticate, (req, res) => {
  res.json({ ticket: tickets.getTicket(parseId(req), req.user) });
});

router.patch(
  '/tickets/:id/assign',
  authenticate,
  requireRole('technician', 'head'),
  validate(v.assign),
  (req, res) => {
    res.json({ ticket: tickets.assignTicket(parseId(req), Number(req.body.assigneeId), req.user) });
  }
);

router.patch('/tickets/:id/status', authenticate, validate(v.status), (req, res) => {
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  res.json({ ticket: tickets.changeStatus(parseId(req), req.body.status, note, req.user) });
});

router.patch(
  '/tickets/:id/priority',
  authenticate,
  requireRole('head'),
  validate(v.priority),
  (req, res) => {
    res.json({ ticket: tickets.changePriority(parseId(req), req.body.priority, req.user) });
  }
);

router.post('/tickets/:id/comments', authenticate, validate(v.comment), (req, res) => {
  const ticket = tickets.addComment(parseId(req), req.body.note.trim(), req.user);
  res.status(201).json({ ticket });
});

router.post(
  '/tickets/:id/contact-technician',
  authenticate,
  requireRole('head'),
  validate(v.contactTechnician),
  async (req, res) => {
    const ticket = tickets.getTicket(parseId(req), req.user);
    if (ticket.assignee_role !== 'technician' || !ticket.assignee_email) {
      throw conflict('This ticket has no assigned technician to contact.');
    }
    if (!mailer.isConfigured()) {
      return res.status(503).json({
        error: 'Email is not configured on the server. Set up Gmail or EmailJS in Render settings.',
      });
    }

    const subjectTitle = ticket.title.replace(/[\r\n]+/g, ' ').trim();
    let via;
    try {
      via = await mailer.send({
        to: ticket.assignee_email,
        subject: `Re: [${ticket.code}] ${subjectTitle}`,
        text: [
          `Message from ${req.user.name} (IT Head):`,
          '',
          req.body.message.trim(),
          '',
          `Ticket: ${config.appUrl}/ticket?id=${ticket.id}`,
        ].join('\n'),
      });
    } catch (err) {
      console.error(`[email] Could not contact technician for ${ticket.code}:`, err);
      return res.status(502).json({
        error: 'Email could not be delivered. Check the Render logs for the email-provider error.',
      });
    }
    tickets.addHistory(ticket.id, req.user.id, 'technician_contacted', {
      note: 'E-mailed the assigned technician',
    });
    res.json({ sent: true, via });
  }
);

/* ---------------------------- Users ---------------------------- */

router.get('/users/assignable', authenticate, requireRole('technician', 'head'), (req, res) => {
  res.json({ users: users.listAssignable() });
});

router.get('/users', authenticate, requireRole('head'), (req, res) => {
  res.json({ users: users.listUsers() });
});

router.post('/users', authenticate, requireRole('head'), validate(v.newUser), async (req, res) => {
  res.status(201).json({ user: await users.createUser(req.body, req.user) });
});

router.patch(
  '/users/:id',
  authenticate,
  requireRole('head'),
  validate(v.updateUser),
  async (req, res) => {
    res.json({ user: await users.updateUser(parseId(req), req.body, req.user) });
  }
);

/* --------------------------- Reports --------------------------- */

router.get('/reports/summary', authenticate, requireRole('technician', 'head'), (req, res) => {
  res.json(reports.summary());
});

router.get('/reports/overdue', authenticate, requireRole('technician', 'head'), (req, res) => {
  const rows = reports.overdue();
  if (req.query.format === 'csv') {
    audit.tryRecord('report_exported', {
      actorId: req.user.id,
      detail: `Overdue tickets CSV (${rows.length} ticket${rows.length === 1 ? '' : 's'})`,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="overdue-tickets-${stamp}.csv"`);
    return res.send(`﻿${reports.overdueCsv(rows)}`);
  }
  return res.json({ generatedAt: new Date().toISOString(), count: rows.length, tickets: rows });
});

/* -------------------------- Audit log -------------------------- */

router.get('/audit', authenticate, requireRole('head'), (req, res) => {
  res.json(audit.list(req.query));
});

module.exports = router;

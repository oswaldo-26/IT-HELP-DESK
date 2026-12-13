'use strict';
/**
 * Sends e-mail through a Gmail account with Nodemailer (free, about 500 messages a day).
 * Needs GMAIL_USER and GMAIL_APP_PASSWORD: an App Password, not the normal Gmail
 * password (Google Account → Security → 2-Step Verification → App passwords).
 */
const nodemailer = require('nodemailer');
const config = require('../config');

let transport = null; // created on first use

function isConfigured() {
  return Boolean(config.gmailUser && config.gmailAppPassword);
}

function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: config.gmailUser, pass: config.gmailAppPassword },
      // Give up quickly if the host blocks e-mail ports, instead of hanging for minutes.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return transport;
}

/** Sends one plain-text e-mail. Rejects if Gmail refuses it or cannot be reached. */
function sendMail({ to, subject, text }) {
  return getTransport().sendMail({
    from: { name: config.emailFromName, address: config.gmailUser },
    to,
    subject,
    text,
  });
}

/** Replace the Gmail connection (tests use a fake one so nothing is really sent). */
function useTransport(fake) {
  transport = fake;
}

module.exports = { isConfigured, sendMail, useTransport };

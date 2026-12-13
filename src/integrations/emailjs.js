'use strict';
/**
 * Sends e-mail through the EmailJS REST API (free, about 200 e-mails a month).
 * EmailJS sends it with the Gmail account connected in its dashboard. It uses a normal
 * HTTPS request (port 443), so it works on hosts that block the ports Gmail needs,
 * such as Render's free plan.
 *
 * The EmailJS template must use these variables:
 *   To Email: {{to_email}}   Subject: {{subject}}   From Name: {{from_name}}   Content: {{message}}
 */
const config = require('../config');

const API_URL = 'https://api.emailjs.com/api/v1.0/email/send';
const TIMEOUT_MS = 10_000;

function isConfigured() {
  return Boolean(config.emailjsServiceId && config.emailjsTemplateId && config.emailjsPublicKey);
}

/** Sends one plain-text e-mail. Rejects if EmailJS refuses it or cannot be reached. */
async function sendMail({ to, subject, text }) {
  const body = {
    service_id: config.emailjsServiceId,
    template_id: config.emailjsTemplateId,
    user_id: config.emailjsPublicKey,
    template_params: { to_email: to, subject, message: text, from_name: config.emailFromName },
  };
  // The private key proves the request comes from our server (needed when "strict mode" is on).
  if (config.emailjsPrivateKey) body.accessToken = config.emailjsPrivateKey;

  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    // EmailJS explains errors in plain text, e.g. "The Public Key is invalid".
    const reason = (await res.text().catch(() => '')).trim() || 'no details';
    throw new Error(`EmailJS answered ${res.status}: ${reason}`);
  }
  return { status: res.status };
}

module.exports = { isConfigured, sendMail };

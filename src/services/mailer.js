'use strict';
/**
 * Picks how e-mail is sent. Gmail is tried first; if it fails (for example because
 * the host blocks its ports), EmailJS is tried as a backup. Only the services that
 * are set up in .env are used.
 */
const gmail = require('../integrations/gmail');
const emailjs = require('../integrations/emailjs');

const SERVICES = [
  { name: 'Gmail', client: gmail },
  { name: 'EmailJS', client: emailjs },
];

const ready = () => SERVICES.filter((s) => s.client.isConfigured());

/** Names of the services that are set up, in the order they are tried. */
function services() {
  return ready().map((s) => s.name);
}

function isConfigured() {
  return ready().length > 0;
}

/**
 * Sends one e-mail with the first service that works. Resolves to that service's
 * name; rejects with every service's error if none of them could send it.
 */
async function send(mail) {
  const errors = [];
  for (const service of ready()) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await service.client.sendMail(mail);
      return service.name;
    } catch (err) {
      errors.push(`${service.name}: ${err.message}`);
    }
  }
  throw new Error(errors.length ? errors.join('; ') : 'no e-mail service is set up');
}

module.exports = { services, isConfigured, send };

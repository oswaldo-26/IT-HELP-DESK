'use strict';
/**
 * Central configuration. Every value can be overridden with an environment
 * variable (set them in hPanel → Node.js app → Environment variables, or in .env).
 */
const path = require('path');
const crypto = require('crypto');

require('dotenv').config({ quiet: true });

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

const env = process.env.NODE_ENV || 'development';

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  jwtSecret = crypto.randomBytes(32).toString('hex');
  if (env === 'production') {
    console.warn(
      '[config] JWT_SECRET is not set. A random secret was generated, so users will be ' +
        'logged out whenever the app restarts. Set JWT_SECRET in your environment variables.'
    );
  }
}

const dbPath =
  process.env.DB_PATH ||
  (env === 'test' ? ':memory:' : path.join(__dirname, '..', 'data', 'helpdesk.db'));

const port = int(process.env.PORT, 3000);

const config = {
  env,
  isTest: env === 'test',
  port,
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  dbPath,

  // Seed demo users + sample tickets when the database is empty.
  seedDemo: bool(process.env.SEED_DEMO, true),
  // Used only when SEED_DEMO=false and no IT head account exists yet.
  adminEmail: process.env.ADMIN_EMAIL || 'admin@helpdesk.local',
  adminPassword: process.env.ADMIN_PASSWORD || 'ChangeMe@123',
  adminName: process.env.ADMIN_NAME || 'IT Head',

  // SLA clock: "calendar" (24/7) or "business" (office hours only).
  slaMode: (process.env.SLA_MODE || 'calendar').toLowerCase() === 'business' ? 'business' : 'calendar',
  businessHours: {
    startHour: int(process.env.BUSINESS_START_HOUR, 8),
    endHour: int(process.env.BUSINESS_END_HOUR, 17),
    workdays: (process.env.BUSINESS_WORKDAYS || '1,2,3,4,5')
      .split(',')
      .map((d) => parseInt(d, 10))
      .filter((d) => d >= 0 && d <= 6),
    // Offset of the office time zone from UTC in minutes (Asia/Manila = +480).
    tzOffsetMinutes: int(process.env.TZ_OFFSET_MINUTES, 480),
  },
  // Country whose public holidays pause the business clock (ISO code, empty = ignore holidays).
  holidayCountry: (process.env.HOLIDAY_COUNTRY ?? 'PH').trim().toUpperCase(),
  // Last downloaded holiday list, kept next to the database for when the API is down.
  holidayCachePath: dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'holidays.json'),

  // How often (ms) the background overdue monitor scans for SLA breaches. 0 disables it.
  overdueScanMs: int(process.env.OVERDUE_SCAN_MS, 60_000),

  // Address people use to open the app; used for links in e-mails.
  appUrl: (process.env.APP_URL || `http://localhost:${port}`).trim().replace(/\/+$/, ''),
  // Gmail account that e-mails technicians when a ticket is assigned (both empty = off).
  gmailUser: (process.env.GMAIL_USER || '').trim(),
  // Google shows App Passwords in groups of four ("abcd efgh ..."); spaces are removed.
  gmailAppPassword: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''),
  // EmailJS: backup (or only) way to send, over HTTPS, for hosts that block Gmail's ports.
  emailjsServiceId: (process.env.EMAILJS_SERVICE_ID || '').trim(),
  emailjsTemplateId: (process.env.EMAILJS_TEMPLATE_ID || '').trim(),
  emailjsPublicKey: (process.env.EMAILJS_PUBLIC_KEY || '').trim(),
  emailjsPrivateKey: (process.env.EMAILJS_PRIVATE_KEY || '').trim(),
  emailFromName: (process.env.EMAIL_FROM_NAME || 'IT Help Desk').trim(),
};

module.exports = config;

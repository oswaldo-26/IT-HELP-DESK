'use strict';
/**
 * Entry file. On Hostinger set "Entry file" to: server.js
 *
 * Start-up sequence (async):
 *   1. open the SQLite database (creates it on first run)
 *   2. load public holidays (business SLA mode only; the app still starts if the API is down)
 *   3. seed demo data or the first admin account if the database is empty
 *   4. register notification callbacks + start the overdue monitor
 *   5. listen on PORT (Hostinger provides PORT automatically)
 */
const config = require('./src/config');
const db = require('./src/db');
const createApp = require('./src/app');
const { seedIfEmpty } = require('./src/seed');
const notifier = require('./src/services/notifier');
const overdueMonitor = require('./src/services/overdueMonitor');
const holidays = require('./src/services/holidayService');
const emailNotifications = require('./src/services/emailNotifications');

function registerNotificationLogging() {
  notifier.on('ticket:created', (t) => console.log(`[event] ${t.code} created (${t.priority})`));
  notifier.on('ticket:assigned', (t, who) => console.log(`[event] ${t.code} assigned to ${who.name}`));
  notifier.on('ticket:status', (t, from, to) => console.log(`[event] ${t.code} ${from} → ${to}`));
  notifier.on('ticket:overdue', (t, kind) =>
    console.warn(`[event] ${t.code} breached its ${kind} target (overdue ${t.overdueText})`)
  );
}

async function main() {
  await db.init(config.dbPath);
  console.log(`[db] Using ${db.filePath() || 'in-memory database'}`);

  const stopHolidays = await holidays.start();
  await seedIfEmpty();
  registerNotificationLogging();
  emailNotifications.register();
  const stopMonitor = overdueMonitor.start(config.overdueScanMs);

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`[server] IT Help Desk running on port ${config.port} (${config.env}, SLA: ${config.slaMode})`);
  });

  const shutdown = (signal) => {
    console.log(`[server] ${signal} received, shutting down...`);
    stopMonitor();
    stopHolidays();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] Failed to start:', err);
  process.exit(1);
});

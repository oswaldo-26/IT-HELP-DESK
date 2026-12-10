'use strict';
/**
 * npm run seed      → seed the database if it is empty
 * npm run reset-db  → DELETE the database file and re-seed demo data
 */
const fs = require('fs');
const config = require('../src/config');
const db = require('../src/db');
const { seedIfEmpty } = require('../src/seed');
const holidays = require('../src/services/holidayService');

async function run() {
  const reset = process.argv.includes('--reset');
  if (reset && config.dbPath !== ':memory:' && fs.existsSync(config.dbPath)) {
    fs.unlinkSync(config.dbPath);
    console.log(`Deleted ${config.dbPath}`);
  }
  await db.init(config.dbPath);
  await holidays.load();
  const result = await seedIfEmpty({ demo: reset ? true : config.seedDemo });
  console.log(`Seed result: ${result}`);
  db.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

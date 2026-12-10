'use strict';
/**
 * Keeps the public holidays used by the business-hours SLA clock.
 *
 * Holidays are downloaded from Nager.Date at start-up and refreshed daily. If the
 * API is down the app keeps working with the last list it saved on disk or, if it
 * never had one, counts holidays as normal working days until a retry succeeds.
 *
 * Nothing is downloaded in calendar (24/7) mode because holidays do not matter there.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const time = require('../utils/time');
const nagerDate = require('../integrations/nagerDate');

const REFRESH_MS = time.DAY;
const RETRY_MS = 10 * time.MINUTE;

let byYear = {}; // { 2026: [{ date, name }], ... }
let dateKeys = new Set(); // every known holiday as "YYYY-MM-DD"
let updatedAt = null;
let source = 'none'; // none | cache | api

const isEnabled = () => config.slaMode === 'business' && Boolean(config.holidayCountry);

function setHolidays(years, from, at) {
  // Built first: if a damaged cache file makes this throw, the current list is kept.
  const keys = new Set(Object.values(years).flatMap((list) => list.map((h) => h.date)));
  byYear = years;
  dateKeys = keys;
  source = from;
  updatedAt = at;
}

/** Forget everything in memory (used by tests). */
function reset() {
  setHolidays({}, 'none', null);
}

function readCache() {
  if (!config.holidayCachePath || !fs.existsSync(config.holidayCachePath)) return;
  try {
    const saved = JSON.parse(fs.readFileSync(config.holidayCachePath, 'utf8'));
    if (saved.country === config.holidayCountry) setHolidays(saved.years, 'cache', saved.updatedAt);
  } catch (err) {
    console.warn(`[holidays] Ignoring unreadable cache file: ${err.message}`);
  }
}

function writeCache() {
  if (!config.holidayCachePath) return;
  try {
    fs.mkdirSync(path.dirname(config.holidayCachePath), { recursive: true });
    fs.writeFileSync(
      config.holidayCachePath,
      JSON.stringify({ country: config.holidayCountry, updatedAt, years: byYear }, null, 2)
    );
  } catch (err) {
    console.warn(`[holidays] Could not save the cache file: ${err.message}`);
  }
}

/**
 * Download last, this and next year (tickets can span New Year). Never throws:
 * a year that fails keeps its previous list. Resolves to true if every year succeeded.
 */
async function refresh(now = new Date()) {
  const thisYear = Number(time.localDateKey(now, config.businessHours.tzOffsetMinutes).slice(0, 4));
  const years = [thisYear - 1, thisYear, thisYear + 1];
  const results = await Promise.allSettled(
    years.map((year) => nagerDate.fetchPublicHolidays(year, config.holidayCountry))
  );

  const merged = { ...byYear };
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') merged[years[i]] = result.value;
    else console.warn(`[holidays] ${years[i]} not updated: ${result.reason.message}`);
  });

  if (results.some((r) => r.status === 'fulfilled')) {
    setHolidays(merged, 'api', time.toISO(now));
    writeCache();
  }
  return results.every((r) => r.status === 'fulfilled');
}

/** Load the saved list, then try to update it. Resolves to true if fully up to date. */
async function load() {
  if (!isEnabled()) return true;
  readCache();
  return refresh();
}

/** Load holidays and keep them fresh in the background. Resolves to a stop() function. */
async function start() {
  if (!isEnabled()) return () => {};
  let timer;
  let stopped = false;
  const schedule = (ok) => {
    if (stopped) return;
    timer = setTimeout(async () => schedule(await refresh()), ok ? REFRESH_MS : RETRY_MS);
    timer.unref();
  };
  schedule(await load());
  console.log(`[holidays] ${dateKeys.size} ${config.holidayCountry} holidays loaded (source: ${source})`);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Set of "YYYY-MM-DD" office-local dates on which the SLA clock is paused. */
function dates() {
  return dateKeys;
}

/** Current state, for GET /api/holidays. */
function status() {
  return {
    enabled: isEnabled(),
    country: config.holidayCountry || null,
    source,
    updatedAt,
    holidays: Object.keys(byYear)
      .sort()
      .flatMap((year) => byYear[year]),
  };
}

module.exports = { load, refresh, start, dates, status, reset };

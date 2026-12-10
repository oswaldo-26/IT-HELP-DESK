'use strict';
/**
 * Client for the Nager.Date public-holiday API (https://date.nager.at, free, no key).
 * It only talks to the API: caching and failure handling live in
 * services/holidayService.js.
 */
const BASE_URL = 'https://date.nager.at/api/v3';
const TIMEOUT_MS = 5_000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Nationwide public holidays of one year, e.g. [{ date: '2026-12-25', name: 'Christmas Day' }].
 * Throws on a network error, time-out, non-200 status or unexpected response.
 */
async function fetchPublicHolidays(year, countryCode) {
  const url = `${BASE_URL}/PublicHolidays/${year}/${encodeURIComponent(countryCode)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status !== 200) {
    throw new Error(`Nager.Date answered HTTP ${res.status} for ${countryCode} ${year}`);
  }

  const body = await res.json();
  if (!Array.isArray(body) || !body.length || !body.every((h) => h && DATE_KEY.test(h.date))) {
    throw new Error(`Nager.Date sent an unexpected response for ${countryCode} ${year}`);
  }

  // Skip regional holidays and observances: the office is still open on those days.
  return body
    .filter((h) => h.global && Array.isArray(h.types) && h.types.includes('Public'))
    .map((h) => ({ date: h.date, name: h.name }));
}

module.exports = { fetchPublicHolidays };

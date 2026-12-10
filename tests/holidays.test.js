const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const config = require('../src/config');
const db = require('../src/db');
const createApp = require('../src/app');
const time = require('../src/utils/time');
const sla = require('../src/utils/sla');
const users = require('../src/services/userService');
const holidays = require('../src/services/holidayService');
const { fetchPublicHolidays } = require('../src/integrations/nagerDate');

// Fixed clock: Thursday 10 December 2026, 09:00 in Manila.
const NOW = new Date('2026-12-10T01:00:00Z');
const ph = (local) => new Date(`${local}+08:00`);

const original = {
  fetch: global.fetch,
  slaMode: config.slaMode,
  holidayCountry: config.holidayCountry,
  holidayCachePath: config.holidayCachePath,
};
let tmpDir;

const holiday = (date, name, extra = {}) => ({ date, name, global: true, types: ['Public'], ...extra });
const reply = (body, status = 200) => ({ status, json: async () => body });

/** Fake API: Christmas Eve, Christmas, Rizal Day and New Year's Eve of the requested year. */
function apiIsUp() {
  global.fetch = jest.fn(async (url) => {
    const year = url.match(/PublicHolidays\/(\d{4})\//)[1];
    return reply([
      holiday(`${year}-12-24`, 'Christmas Eve'),
      holiday(`${year}-12-25`, 'Christmas Day'),
      holiday(`${year}-12-30`, 'Rizal Day'),
      holiday(`${year}-12-31`, 'Last Day of The Year'),
    ]);
  });
}

function apiIsDown() {
  global.fetch = jest.fn(async () => {
    throw new TypeError('fetch failed');
  });
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpdesk-holidays-'));
  config.slaMode = 'business';
  config.holidayCountry = 'PH';
  config.holidayCachePath = path.join(tmpDir, 'holidays.json');
  holidays.reset();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  const { fetch, ...settings } = original;
  global.fetch = fetch;
  Object.assign(config, settings);
  holidays.reset();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('business-hours maths with holidays', () => {
  const PH = { startHour: 8, endHour: 17, workdays: [1, 2, 3, 4, 5], tzOffsetMinutes: 480 };
  const XMAS = { ...PH, holidays: ['2026-12-24', '2026-12-25'] };

  test('the clock jumps over holidays and the weekend after them', () => {
    const start = ph('2026-12-23T16:00:00'); // Wednesday
    expect(time.addBusinessMinutes(start, 120, PH)).toEqual(ph('2026-12-24T09:00:00'));
    expect(time.addBusinessMinutes(start, 120, XMAS)).toEqual(ph('2026-12-28T09:00:00')); // Monday
  });

  test('a ticket filed on a holiday starts counting on the next working day', () => {
    expect(time.addBusinessMinutes(ph('2026-12-25T10:00:00'), 60, XMAS)).toEqual(ph('2026-12-28T09:00:00'));
  });

  test('elapsed time does not include holidays', () => {
    const from = ph('2026-12-23T16:00:00');
    const to = ph('2026-12-28T09:00:00');
    expect(time.businessMinutesBetween(from, to, PH)).toBe(120 + 2 * 540);
    expect(time.businessMinutesBetween(from, to, XMAS)).toBe(120);
  });

  test('the holiday follows the office date, not the UTC date', () => {
    // 07:30 on 28 Dec in Manila is still 27 Dec in UTC.
    const cfg = { ...PH, holidays: ['2026-12-28'] };
    expect(time.addBusinessMinutes(ph('2026-12-28T07:30:00'), 60, cfg)).toEqual(ph('2026-12-29T09:00:00'));
  });

  test('addBusinessMinutes and businessMinutesBetween agree across holidays', () => {
    const start = ph('2026-12-23T15:20:00');
    [10, 100, 540, 1000, 2700].forEach((m) => {
      expect(time.businessMinutesBetween(start, time.addBusinessMinutes(start, m, XMAS), XMAS)).toBe(m);
    });
  });
});

describe('Nager.Date client', () => {
  test('requests the year and country, and keeps only nationwide public holidays', async () => {
    global.fetch = jest.fn(async () =>
      reply([
        holiday('2026-12-25', 'Christmas Day'),
        holiday('2026-06-24', 'Manila Day', { global: false }),
        holiday('2026-02-14', "Valentine's Day", { types: ['Observance'] }),
      ])
    );
    expect(await fetchPublicHolidays(2026, 'PH')).toEqual([{ date: '2026-12-25', name: 'Christmas Day' }]);
    expect(global.fetch.mock.calls[0][0]).toBe('https://date.nager.at/api/v3/PublicHolidays/2026/PH');
    expect(global.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal); // has a time-out
  });

  test.each([
    ['HTTP error', async () => reply({ title: 'Unknown country code' }, 404)],
    ['empty list', async () => reply([])],
    ['wrong shape', async () => reply({ hello: 'world' })],
    ['bad date', async () => reply([holiday('25/12/2026', 'Christmas Day')])],
  ])('rejects on %s', async (_label, fakeFetch) => {
    global.fetch = jest.fn(fakeFetch);
    await expect(fetchPublicHolidays(2026, 'PH')).rejects.toThrow(/Nager\.Date/);
  });
});

describe('holiday service', () => {
  test('loads last, this and next year, and SLA due dates then skip holidays', async () => {
    const created = ph('2026-12-23T16:00:00');
    const before = sla.computeDueDates(created, 'high');
    expect(before.resolutionDueAt).toBe(ph('2026-12-24T16:00:00').toISOString());

    apiIsUp();
    expect(await holidays.refresh(NOW)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(holidays.dates().has('2025-12-25')).toBe(true);
    expect(holidays.dates().has('2027-12-25')).toBe(true);

    const after = sla.computeDueDates(created, 'high'); // 2 h response, 9 h resolution
    expect(after.responseDueAt).toBe(ph('2026-12-28T09:00:00').toISOString());
    expect(after.resolutionDueAt).toBe(ph('2026-12-28T16:00:00').toISOString());
  });

  test('a ticket is not overdue during a holiday', async () => {
    apiIsUp();
    await holidays.refresh(NOW);
    const created = ph('2026-12-23T16:00:00').toISOString();
    const due = sla.computeDueDates(created, 'high');
    const ticket = {
      status: 'open',
      created_at: created,
      first_response_at: null,
      resolved_at: null,
      response_due_at: due.responseDueAt,
      resolution_due_at: due.resolutionDueAt,
    };
    expect(sla.evaluate(ticket, ph('2026-12-25T15:00:00')).isOverdueNow).toBe(false);
    const late = sla.evaluate(ticket, ph('2026-12-28T10:00:00'));
    expect(late.isOverdueNow).toBe(true);
    expect(late.responseOverdueMinutes).toBe(60);
  });

  test('API down and nothing saved: no crash, weekends and office hours still apply', async () => {
    apiIsDown();
    expect(await holidays.load()).toBe(false);
    expect(holidays.status()).toMatchObject({ source: 'none', updatedAt: null, holidays: [] });
    expect(sla.computeDueDates(ph('2026-12-11T16:00:00'), 'high').responseDueAt).toBe(
      ph('2026-12-14T09:00:00').toISOString()
    );
  });

  test('API down after a restart: uses the list saved on disk', async () => {
    apiIsUp();
    await holidays.refresh(NOW);
    holidays.reset(); // simulate a restart
    apiIsDown();
    expect(await holidays.load()).toBe(false);
    expect(holidays.status()).toMatchObject({ source: 'cache', updatedAt: NOW.toISOString() });
    expect(holidays.dates().has('2026-12-25')).toBe(true);
  });

  test('one failing year keeps its previous list', async () => {
    apiIsUp();
    await holidays.refresh(NOW);
    const working = global.fetch;
    global.fetch = jest.fn(async (url) => (url.includes('/2026/') ? reply({}, 500) : working(url)));
    expect(await holidays.refresh(NOW)).toBe(false);
    expect(holidays.dates().has('2026-12-25')).toBe(true);
  });

  test.each([
    ['not JSON', '{oops'],
    ['missing years', '{"country":"PH"}'],
    ['another country', '{"country":"US","years":{"2026":[{"date":"2026-07-04","name":"Independence Day"}]}}'],
  ])('ignores a saved file that is %s', async (_label, content) => {
    fs.writeFileSync(config.holidayCachePath, content);
    apiIsDown();
    await holidays.load();
    expect(holidays.dates().size).toBe(0);
    expect(holidays.status().holidays).toEqual([]);
  });

  test('start() retries soon after a failure, then refreshes daily', async () => {
    const timer = jest.spyOn(global, 'setTimeout');
    const delays = () => timer.mock.calls.map((c) => c[1]);

    apiIsDown();
    (await holidays.start())();
    expect(delays()).toContain(10 * time.MINUTE);

    timer.mockClear();
    apiIsUp();
    (await holidays.start())();
    expect(delays()).toContain(time.DAY);
  });

  test.each([
    ['in calendar mode', { slaMode: 'calendar' }],
    ['when no country is set', { holidayCountry: '' }],
  ])('never calls the API %s', async (_label, settings) => {
    Object.assign(config, settings);
    apiIsUp();
    (await holidays.start())();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(holidays.status().enabled).toBe(false);
  });
});

describe('GET /api/holidays', () => {
  afterEach(() => db.close());

  test('needs a login and returns the loaded holidays', async () => {
    await db.init(':memory:');
    const app = createApp();
    await users.createUser({ name: 'Sam', email: 's@test.local', role: 'staff', password: 'Password1!' });
    expect((await request(app).get('/api/holidays')).status).toBe(401);

    apiIsUp();
    await holidays.refresh(NOW);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: 's@test.local', password: 'Password1!' });
    const res = await agent.get('/api/holidays');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enabled: true, country: 'PH', source: 'api' });
    expect(res.body.holidays).toHaveLength(12);
    expect(res.body.holidays).toContainEqual({ date: '2026-12-25', name: 'Christmas Day' });
  });
});

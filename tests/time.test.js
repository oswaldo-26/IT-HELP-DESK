const time = require('../src/utils/time');

// Office: Mon–Fri 08:00–17:00, Asia/Manila (UTC+8)
const PH = { startHour: 8, endHour: 17, workdays: [1, 2, 3, 4, 5], tzOffsetMinutes: 480 };
// Helper: Manila wall-clock → UTC Date
const ph = (s) => new Date(`${s}+08:00`);

describe('basic date computations', () => {
  test('diffMinutes counts whole minutes and can be negative', () => {
    expect(time.diffMinutes('2026-12-07T00:00:00Z', '2026-12-07T01:30:00Z')).toBe(90);
    expect(time.diffMinutes('2026-12-07T01:30:00Z', '2026-12-07T00:00:00Z')).toBe(-90);
  });

  test('addMinutes / addHours return new Date objects', () => {
    const start = new Date('2026-12-07T00:00:00Z');
    expect(time.addMinutes(start, 45).toISOString()).toBe('2026-12-07T00:45:00.000Z');
    expect(time.addHours(start, 26).toISOString()).toBe('2026-12-08T02:00:00.000Z');
    expect(start.toISOString()).toBe('2026-12-07T00:00:00.000Z'); // not mutated
  });

  test('toDate rejects invalid input', () => {
    expect(() => time.toDate('not a date')).toThrow(TypeError);
  });

  test.each([
    [0, '0m'],
    [5, '5m'],
    [75, '1h 15m'],
    [1440, '1d'],
    [1500, '1d 1h'],
    [2 * 1440 + 3 * 60 + 15, '2d 3h'],
    [-90, '-1h 30m'],
    [null, '—'],
  ])('formatDuration(%p) → %p', (minutes, expected) => {
    expect(time.formatDuration(minutes)).toBe(expected);
  });

  test('localDateKey and formatLocal use the office offset', () => {
    // 2026-12-07 20:30 UTC is already 2026-12-08 04:30 in Manila
    expect(time.localDateKey('2026-12-07T20:30:00Z', 480)).toBe('2026-12-08');
    expect(time.formatLocal('2026-12-07T20:30:00Z', 480)).toBe('2026-12-08 04:30');
  });

  test('lastNDays returns n keys ending today, oldest first', () => {
    const days = time.lastNDays(3, '2026-12-07T05:00:00Z', 480);
    expect(days).toEqual(['2026-12-05', '2026-12-06', '2026-12-07']);
  });
});

describe('business-hours computations (Mon–Fri 08:00–17:00, UTC+8)', () => {
  test('adds within the same day', () => {
    const due = time.addBusinessMinutes(ph('2026-12-07T09:00:00'), 120, PH); // Monday
    expect(due.toISOString()).toBe(ph('2026-12-07T11:00:00').toISOString());
  });

  test('rolls over the weekend: Friday 16:00 + 2h → Monday 09:00', () => {
    const due = time.addBusinessMinutes(ph('2026-12-11T16:00:00'), 120, PH);
    expect(due.toISOString()).toBe(ph('2026-12-14T09:00:00').toISOString());
  });

  test('a ticket filed at night starts counting at 08:00 next working day', () => {
    const due = time.addBusinessMinutes(ph('2026-12-08T22:15:00'), 60, PH);
    expect(due.toISOString()).toBe(ph('2026-12-09T09:00:00').toISOString());
  });

  test('a ticket filed on Saturday starts Monday', () => {
    const due = time.addBusinessMinutes(ph('2026-12-12T10:00:00'), 30, PH);
    expect(due.toISOString()).toBe(ph('2026-12-14T08:30:00').toISOString());
  });

  test('businessMinutesBetween skips nights and weekends', () => {
    expect(time.businessMinutesBetween(ph('2026-12-11T16:00:00'), ph('2026-12-14T09:00:00'), PH)).toBe(120);
    expect(time.businessMinutesBetween(ph('2026-12-07T08:00:00'), ph('2026-12-08T08:00:00'), PH)).toBe(540);
    expect(time.businessMinutesBetween(ph('2026-12-12T08:00:00'), ph('2026-12-13T20:00:00'), PH)).toBe(0);
    expect(time.businessMinutesBetween(ph('2026-12-08T10:00:00'), ph('2026-12-07T10:00:00'), PH)).toBe(0);
  });

  test('addBusinessMinutes and businessMinutesBetween agree', () => {
    const start = ph('2026-12-10T15:20:00');
    [10, 100, 539, 540, 1000, 2700].forEach((m) => {
      const end = time.addBusinessMinutes(start, m, PH);
      expect(time.businessMinutesBetween(start, end, PH)).toBe(m);
    });
  });

  test('rejects an invalid office-hours configuration', () => {
    expect(() => time.addBusinessMinutes(new Date(), 10, { ...PH, endHour: 8 })).toThrow(RangeError);
  });
});

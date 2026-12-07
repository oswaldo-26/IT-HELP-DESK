const sla = require('../src/utils/sla');

const CAL = { mode: 'calendar' };
const BIZ = {
  mode: 'business',
  business: { startHour: 8, endHour: 17, workdays: [1, 2, 3, 4, 5], tzOffsetMinutes: 480 },
};
const created = '2026-12-07T01:00:00.000Z'; // Monday 09:00 in Manila

function ticket(overrides) {
  const due = sla.computeDueDates(created, overrides.priority || 'high', CAL);
  return {
    priority: 'high',
    status: 'open',
    created_at: created,
    first_response_at: null,
    resolved_at: null,
    response_due_at: due.responseDueAt,
    resolution_due_at: due.resolutionDueAt,
    ...overrides,
  };
}

describe('SLA due dates', () => {
  test('calendar mode: critical = 1h response, 4h resolution', () => {
    const due = sla.computeDueDates(created, 'critical', CAL);
    expect(due.responseDueAt).toBe('2026-12-07T02:00:00.000Z');
    expect(due.resolutionDueAt).toBe('2026-12-07T05:00:00.000Z');
  });

  test('calendar mode: low = 24h response, 5 days resolution', () => {
    const due = sla.computeDueDates(created, 'low', CAL);
    expect(due.responseDueAt).toBe('2026-12-08T01:00:00.000Z');
    expect(due.resolutionDueAt).toBe('2026-12-12T01:00:00.000Z');
  });

  test('business mode: high resolution = 1 business day (9h) → next day 09:00', () => {
    const due = sla.computeDueDates(created, 'high', BIZ);
    expect(due.responseDueAt).toBe('2026-12-07T03:00:00.000Z'); // 11:00 Manila
    expect(due.resolutionDueAt).toBe('2026-12-08T01:00:00.000Z'); // Tue 09:00 Manila
  });

  test('unknown priority throws', () => {
    expect(() => sla.policyFor('urgent', CAL)).toThrow(RangeError);
  });
});

describe('SLA evaluation', () => {
  test('pending ticket inside its window shows remaining time', () => {
    const s = sla.evaluate(ticket({}), '2026-12-07T02:00:00Z', CAL); // 1h after creation
    expect(s.responseBreached).toBe(false);
    expect(s.responseRemainingMinutes).toBe(180);
    expect(s.isOverdueNow).toBe(false);
  });

  test('no response after the due date → overdue', () => {
    const s = sla.evaluate(ticket({}), '2026-12-07T06:30:00Z', CAL); // 5h30 later, target 4h
    expect(s.responseBreached).toBe(true);
    expect(s.responseOverdueMinutes).toBe(90);
    expect(s.isOverdueNow).toBe(true);
  });

  test('late response is recorded as a breach with exact response time', () => {
    const t = ticket({ status: 'in_progress', first_response_at: '2026-12-07T05:30:00Z' });
    const s = sla.evaluate(t, '2026-12-07T06:00:00Z', CAL);
    expect(s.responseMinutes).toBe(270);
    expect(s.responseBreached).toBe(true);
    expect(s.responseOverdueMinutes).toBe(30);
    expect(s.isOverdueNow).toBe(false); // already responded, resolution still within 24h
  });

  test('resolved on time', () => {
    const t = ticket({
      status: 'resolved',
      first_response_at: '2026-12-07T01:20:00Z',
      resolved_at: '2026-12-07T09:00:00Z',
    });
    const s = sla.evaluate(t, '2026-12-09T00:00:00Z', CAL);
    expect(s.responseMinutes).toBe(20);
    expect(s.resolutionMinutes).toBe(480);
    expect(s.resolutionBreached).toBe(false);
    expect(s.isOverdueNow).toBe(false);
  });

  test('cancelled ticket is never overdue', () => {
    const t = ticket({ status: 'closed' });
    const s = sla.evaluate(t, '2026-12-20T00:00:00Z', CAL);
    expect(s.isOverdueNow).toBe(false);
  });
});

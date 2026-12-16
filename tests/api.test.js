const request = require('supertest');
const db = require('../src/db');
const createApp = require('../src/app');
const users = require('../src/services/userService');
const auditService = require('../src/services/auditService');
const overdueMonitor = require('../src/services/overdueMonitor');

let app;
const tokens = {};
const ids = {};

async function login(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return res.body.token;
}

const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });

beforeAll(async () => {
  await db.init(':memory:');
  app = createApp();
  const people = [
    ['head', 'Hannah Head', 'head@test.local', 'head'],
    ['tech', 'Tom Tech', 'tech@test.local', 'technician'],
    ['tech2', 'Tina Tech', 'tech2@test.local', 'technician'],
    ['staff', 'Sam Staff', 'staff@test.local', 'staff'],
    ['staff2', 'Sue Staff', 'staff2@test.local', 'staff'],
  ];
  for (const [key, name, email, role] of people) {
    // eslint-disable-next-line no-await-in-loop
    const u = await users.createUser({ name, email, role, password: 'Password1!' });
    ids[key] = u.id;
    // eslint-disable-next-line no-await-in-loop
    tokens[key] = await login(email, 'Password1!');
  }
});

afterAll(() => db.close());

describe('auth & middleware', () => {
  test('GET /api/health is public', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  test('browsers re-check pages, scripts and styles so updates show up at once', async () => {
    for (const url of ['/users', '/js/pages/users.js', '/css/styles.css']) {
      // eslint-disable-next-line no-await-in-loop
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-cache');
      // eslint-disable-next-line no-await-in-loop
      const again = await request(app).get(url).set('If-None-Match', res.headers.etag);
      expect(again.status).toBe(304);
    }
  });

  test('wrong password → 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'staff@test.local', password: 'nope' });
    expect(res.status).toBe(401);
  });

  test('login sets an httpOnly cookie that authenticates later requests', async () => {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email: 'staff@test.local', password: 'Password1!' });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie'][0]).toMatch(/hd_token=.*HttpOnly/);
    const me = await agent.get('/api/auth/me');
    expect(me.body.user.email).toBe('staff@test.local');
    expect(me.body.user.password_hash).toBeUndefined();
  });

  test('protected routes need a token', async () => {
    expect((await request(app).get('/api/tickets')).status).toBe(401);
    expect((await request(app).get('/api/tickets').set('Authorization', 'Bearer bad')).status).toBe(401);
  });

  test('role middleware blocks staff from reports and user admin', async () => {
    expect((await request(app).get('/api/reports/summary').set(as('staff'))).status).toBe(403);
    expect((await request(app).get('/api/users').set(as('tech'))).status).toBe(403);
  });

  test('unknown API route → 404 JSON', async () => {
    const res = await request(app).get('/api/nope').set(as('staff'));
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/No API route/);
  });

  test('malformed JSON → 400', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as('staff'))
      .set('Content-Type', 'application/json')
      .send('{bad json');
    expect(res.status).toBe(400);
  });
});

describe('ticket lifecycle with response-time tracking', () => {
  let ticketId;

  test('validation rejects incomplete tickets', async () => {
    const res = await request(app).post('/api/tickets').set(as('staff')).send({ title: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.details.errors.length).toBeGreaterThan(1);
  });

  test('staff submits a ticket with priority and SLA due dates', async () => {
    const res = await request(app).post('/api/tickets').set(as('staff')).send({
      title: 'Printer offline',
      description: 'The 2nd floor printer shows offline.',
      category: 'Printer',
      priority: 'critical',
    });
    expect(res.status).toBe(201);
    const t = res.body.ticket;
    ticketId = t.id;
    expect(t.code).toBe(`HD-${String(t.id).padStart(5, '0')}`);
    expect(t.status).toBe('open');
    const created = new Date(t.created_at).getTime();
    expect(new Date(t.response_due_at).getTime() - created).toBe(60 * 60 * 1000);
    expect(new Date(t.resolution_due_at).getTime() - created).toBe(4 * 60 * 60 * 1000);
    expect(t.sla.responseRemainingMinutes).toBeGreaterThan(55);
  });

  test('other staff cannot see the ticket; requester can', async () => {
    expect((await request(app).get(`/api/tickets/${ticketId}`).set(as('staff2'))).status).toBe(404);
    const list = await request(app).get('/api/tickets').set(as('staff2'));
    expect(list.body.tickets).toHaveLength(0);
    expect((await request(app).get(`/api/tickets/${ticketId}`).set(as('staff'))).status).toBe(200);
  });

  test('staff cannot assign; technician cannot assign to someone else', async () => {
    const r1 = await request(app).patch(`/api/tickets/${ticketId}/assign`).set(as('staff')).send({ assigneeId: ids.tech });
    expect(r1.status).toBe(403);
    const r2 = await request(app).patch(`/api/tickets/${ticketId}/assign`).set(as('tech')).send({ assigneeId: ids.tech2 });
    expect(r2.status).toBe(403);
  });

  test('cannot assign to a staff member', async () => {
    const res = await request(app).patch(`/api/tickets/${ticketId}/assign`).set(as('head')).send({ assigneeId: ids.staff });
    expect(res.status).toBe(400);
  });

  test('IT head assigns to a technician → status "assigned", assigned_at set, no response yet', async () => {
    const res = await request(app).patch(`/api/tickets/${ticketId}/assign`).set(as('head')).send({ assigneeId: ids.tech });
    expect(res.status).toBe(200);
    expect(res.body.ticket.status).toBe('assigned');
    expect(res.body.ticket.assignee_id).toBe(ids.tech);
    expect(res.body.ticket.assignee_email).toBe('tech@test.local');
    expect(res.body.ticket.assignee_role).toBe('technician');
    expect(res.body.ticket.assigned_at).toBeTruthy();
    expect(res.body.ticket.first_response_at).toBeNull();
  });

  test('a technician who is not the assignee cannot change status', async () => {
    const res = await request(app).patch(`/api/tickets/${ticketId}/status`).set(as('tech2')).send({ status: 'in_progress' });
    expect(res.status).toBe(403);
  });

  test('assignee starts work → first_response_at recorded', async () => {
    const res = await request(app)
      .patch(`/api/tickets/${ticketId}/status`)
      .set(as('tech'))
      .send({ status: 'in_progress', note: 'On my way' });
    expect(res.status).toBe(200);
    expect(res.body.ticket.status).toBe('in_progress');
    expect(res.body.ticket.first_response_at).toBeTruthy();
    expect(res.body.ticket.sla.responseMinutes).toBe(0);
    expect(res.body.ticket.sla.responseBreached).toBe(false);
  });

  test('resolving requires a note', async () => {
    const res = await request(app).patch(`/api/tickets/${ticketId}/status`).set(as('tech')).send({ status: 'resolved' });
    expect(res.status).toBe(400);
  });

  test('resolve → resolved_at and resolution time computed', async () => {
    const res = await request(app)
      .patch(`/api/tickets/${ticketId}/status`)
      .set(as('tech'))
      .send({ status: 'resolved', note: 'Restarted print spooler' });
    expect(res.status).toBe(200);
    expect(res.body.ticket.resolved_at).toBeTruthy();
    expect(res.body.ticket.sla.resolutionMinutes).toBe(0);
    expect(res.body.ticket.sla.resolutionBreached).toBe(false);
  });

  test('requester reopens (note required), technician resolves again, requester closes', async () => {
    const noNote = await request(app).patch(`/api/tickets/${ticketId}/status`).set(as('staff')).send({ status: 'in_progress' });
    expect(noNote.status).toBe(400);

    const reopen = await request(app)
      .patch(`/api/tickets/${ticketId}/status`)
      .set(as('staff'))
      .send({ status: 'in_progress', note: 'Still offline' });
    expect(reopen.status).toBe(200);
    expect(reopen.body.ticket.resolved_at).toBeNull();

    await request(app).patch(`/api/tickets/${ticketId}/status`).set(as('tech')).send({ status: 'resolved', note: 'Replaced cable' });
    const close = await request(app).patch(`/api/tickets/${ticketId}/status`).set(as('staff')).send({ status: 'closed' });
    expect(close.status).toBe(200);
    expect(close.body.ticket.closed_at).toBeTruthy();
  });

  test('closed tickets cannot change or take comments', async () => {
    const move = await request(app).patch(`/api/tickets/${ticketId}/status`).set(as('head')).send({ status: 'in_progress' });
    expect(move.status).toBe(409);
    const comment = await request(app).post(`/api/tickets/${ticketId}/comments`).set(as('staff')).send({ note: 'hi' });
    expect(comment.status).toBe(409);
  });

  test('full status history is kept in order', async () => {
    const res = await request(app).get(`/api/tickets/${ticketId}`).set(as('staff'));
    const actions = res.body.ticket.history.map((h) => h.action);
    expect(actions).toEqual(['created', 'assigned', 'status_change', 'status_change', 'reopened', 'status_change', 'status_change']);
    const statuses = res.body.ticket.history.filter((h) => h.to_status).map((h) => h.to_status);
    expect(statuses).toEqual(['open', 'assigned', 'in_progress', 'resolved', 'in_progress', 'resolved', 'closed']);
  });
});

describe('self-assignment, comments and priority', () => {
  let id;
  beforeAll(async () => {
    const res = await request(app).post('/api/tickets').set(as('staff2')).send({
      title: 'Need VPN access',
      description: 'Please enable VPN for my account.',
      category: 'Account / Access',
      priority: 'low',
    });
    id = res.body.ticket.id;
  });

  test('working on an unassigned ticket is blocked', async () => {
    const res = await request(app).patch(`/api/tickets/${id}/status`).set(as('head')).send({ status: 'in_progress' });
    expect(res.status).toBe(409);
  });

  test('technician takes an unassigned ticket', async () => {
    const res = await request(app).patch(`/api/tickets/${id}/assign`).set(as('tech2')).send({ assigneeId: ids.tech2 });
    expect(res.status).toBe(200);
    expect(res.body.ticket.assignee_name).toBe('Tina Tech');
  });

  test('a comment from IT counts as the first response; requester comments do not', async () => {
    let res = await request(app).post(`/api/tickets/${id}/comments`).set(as('staff2')).send({ note: 'Any update?' });
    expect(res.status).toBe(201);
    expect(res.body.ticket.first_response_at).toBeNull();
    res = await request(app).post(`/api/tickets/${id}/comments`).set(as('tech2')).send({ note: 'Working on it' });
    expect(res.body.ticket.first_response_at).toBeTruthy();
  });

  test('only the IT head changes priority, and due dates are recomputed', async () => {
    expect((await request(app).patch(`/api/tickets/${id}/priority`).set(as('tech2')).send({ priority: 'high' })).status).toBe(403);
    const res = await request(app).patch(`/api/tickets/${id}/priority`).set(as('head')).send({ priority: 'high' });
    expect(res.status).toBe(200);
    const t = res.body.ticket;
    expect(new Date(t.resolution_due_at) - new Date(t.created_at)).toBe(24 * 60 * 60 * 1000);
  });

  test('list filters work (assignee=me, status, search by code)', async () => {
    const mine = await request(app).get('/api/tickets?assignee=me').set(as('tech2'));
    expect(mine.body.tickets.map((t) => t.id)).toEqual([id]);
    const closed = await request(app).get('/api/tickets?status=closed').set(as('head'));
    expect(closed.body.tickets.every((t) => t.status === 'closed')).toBe(true);
    const byCode = await request(app).get(`/api/tickets?q=HD-${String(id).padStart(5, '0')}`).set(as('head'));
    expect(byCode.body.tickets[0].id).toBe(id);
  });
});

describe('overdue report', () => {
  let lateId;
  beforeAll(async () => {
    const res = await request(app).post('/api/tickets').set(as('staff')).send({
      title: 'Email server down',
      description: 'Nobody can send email.',
      category: 'Email',
      priority: 'high',
    });
    lateId = res.body.ticket.id;
    // Pretend it was filed 30 hours ago: response due 26h ago, resolution due 6h ago.
    const h = (n) => new Date(Date.now() - n * 3600 * 1000).toISOString();
    db.run('UPDATE tickets SET created_at = ?, response_due_at = ?, resolution_due_at = ? WHERE id = ?', [
      h(30),
      h(26),
      h(6),
      lateId,
    ]);
  });

  test('lists active tickets past their due dates with how late they are', async () => {
    const res = await request(app).get('/api/reports/overdue').set(as('tech'));
    expect(res.status).toBe(200);
    const row = res.body.tickets.find((t) => t.id === lateId);
    expect(row).toBeDefined();
    expect(row.breaches).toEqual(['response', 'resolution']);
    expect(row.overdueMinutes).toBeGreaterThanOrEqual(26 * 60 - 1);
    expect(row.overdueText).toBe('1d 2h');
  });

  test('overdue=true filter on the ticket list', async () => {
    const res = await request(app).get('/api/tickets?overdue=true').set(as('head'));
    expect(res.body.tickets.map((t) => t.id)).toContain(lateId);
    expect(res.body.tickets.every((t) => t.sla.isOverdueNow)).toBe(true);
  });

  test('CSV export', async () => {
    const res = await request(app).get('/api/reports/overdue?format=csv').set(as('head'));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toMatch(/Ticket,Title,Category/);
    expect(res.text).toMatch(/Email server down/);
  });

  test('background monitor logs each breach once', () => {
    const first = overdueMonitor.scanOnce(new Date());
    expect(first.filter((f) => f.ticket.id === lateId).map((f) => f.kind).sort()).toEqual(['resolution', 'response']);
    const second = overdueMonitor.scanOnce(new Date());
    expect(second.filter((f) => f.ticket.id === lateId)).toHaveLength(0);
  });

  test('summary report aggregates counts, averages and per-technician stats', async () => {
    const res = await request(app).get('/api/reports/summary').set(as('head'));
    expect(res.status).toBe(200);
    expect(res.body.totals.all).toBe(3);
    expect(res.body.totals.overdueNow).toBeGreaterThanOrEqual(1);
    expect(res.body.byStatus.closed).toBe(1);
    expect(res.body.daily.days).toHaveLength(14);
    expect(res.body.byPriority.map((p) => p.priority)).toEqual(['critical', 'high', 'medium', 'low']);
    const tom = res.body.technicians.find((t) => t.name === 'Tom Tech');
    expect(tom.resolved).toBe(1);
  });
});

describe('audit log (IT head)', () => {
  const audit = async (query = '') => (await request(app).get(`/api/audit${query}`).set(as('head'))).body;

  test('only the IT head can read it', async () => {
    expect((await request(app).get('/api/audit')).status).toBe(401);
    expect((await request(app).get('/api/audit').set(as('staff'))).status).toBe(403);
    expect((await request(app).get('/api/audit').set(as('tech'))).status).toBe(403);
    expect((await request(app).get('/api/audit').set(as('head'))).status).toBe(200);
  });

  test('records logins, logouts and failed logins', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: 'tech2@test.local', password: 'Password1!' });
    await agent.post('/api/auth/logout');
    await request(app).post('/api/auth/login').send({ email: 'tech2@test.local', password: 'wrong' });

    const { entries } = await audit(`?type=logins&user=${ids.tech2}`);
    expect(entries.slice(0, 3).map((e) => e.action)).toEqual(['login_failed', 'logout', 'login']);
    expect(entries[0]).toMatchObject({ actor_id: null, target_id: ids.tech2, detail: 'Wrong password' });
    expect(entries[1].actor_name).toBe('Tina Tech');
  });

  test('never stores an unknown email or a password typed at login', async () => {
    await request(app).post('/api/auth/login').send({ email: 'MySecretTypo', password: 'AnotherSecret' });
    const { entries } = await audit('?type=logins');
    expect(entries[0]).toMatchObject({ action: 'login_failed', target_id: null, detail: 'Unknown email' });
    expect(JSON.stringify(db.all('SELECT * FROM audit_log'))).not.toMatch(/MySecretTypo|AnotherSecret/);
  });

  test('logging out without a session is not recorded', async () => {
    const before = (await audit()).total;
    expect((await request(app).post('/api/auth/logout')).status).toBe(200);
    expect((await audit()).total).toBe(before);
  });

  test('records who added or changed an account, without the password', async () => {
    const created = await request(app).post('/api/users').set(as('head'))
      .send({ name: 'Audit Person', email: 'audit@test.local', password: 'Welcome123', role: 'staff' });
    const { id } = created.body.user;
    const update = (body) => request(app).patch(`/api/users/${id}`).set(as('head')).send(body);
    await update({ role: 'technician', department: 'IT', password: 'Changed123' });
    await update({ name: 'Audit Person', role: 'technician', department: 'IT' }); // nothing changed
    await update({ active: false });

    const { entries } = await audit(`?type=accounts&user=${id}`);
    expect(entries.map((e) => [e.action, e.detail])).toEqual([
      ['user_updated', 'Account disabled'],
      ['user_updated', 'Role: Office staff → IT technician; Department: none → IT; Password changed'],
      ['user_created', 'Role: Office staff'],
    ]);
    expect(entries.every((e) => e.actor_name === 'Hannah Head')).toBe(true);
    expect(JSON.stringify(entries)).not.toMatch(/Welcome123|Changed123/);
  });

  test('includes ticket activity and CSV exports', async () => {
    const { entries, total } = await audit('?type=tickets');
    expect(total).toBe(db.get('SELECT COUNT(*) AS n FROM ticket_history').n);
    expect(entries[0].ticket_code).toMatch(/^HD-\d{5}$/);
    expect(entries[0].ticket_title).toBeTruthy();

    await request(app).get('/api/reports/overdue?format=csv').set(as('tech'));
    const exported = (await audit('?type=reports')).entries[0];
    expect(exported).toMatchObject({ action: 'report_exported', actor_name: 'Tom Tech' });
  });

  test('filters technician ticket work separately from other ticket activity', async () => {
    const ticketId = db.get('SELECT id FROM tickets ORDER BY id LIMIT 1').id;
    db.run(
      `INSERT INTO ticket_history (ticket_id, actor_id, action, note, created_at)
       VALUES (?, ?, 'comment', 'Checked the workstation setup', ?)`,
      [ticketId, ids.tech, new Date().toISOString()]
    );
    db.run(
      `INSERT INTO ticket_history (ticket_id, actor_id, action, note, created_at)
       VALUES (?, ?, 'comment', 'Requester follow-up', ?)`,
      [ticketId, ids.staff, new Date().toISOString()]
    );

    const { entries, total } = await audit('?type=technicians');
    expect(total).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.actor_role === 'technician')).toBe(true);
    expect(entries.some((entry) => entry.detail === 'Checked the workstation setup')).toBe(true);
    expect(entries.some((entry) => entry.detail === 'Requester follow-up')).toBe(false);
  });

  test('searches audit entries by action, person, ticket reference and details', async () => {
    auditService.record('report_exported', {
      actorId: ids.head,
      detail: 'Audit-search-check-731',
    });

    const byDetail = await audit('?q=Audit-search-check-731');
    expect(byDetail.total).toBe(1);
    expect(byDetail.entries[0]).toMatchObject({
      action: 'report_exported',
      actor_name: 'Hannah Head',
      detail: 'Audit-search-check-731',
    });

    const byAction = await audit('?q=report_exported');
    expect(byAction.total).toBeGreaterThan(0);
    expect(byAction.entries.every((entry) => entry.action === 'report_exported')).toBe(true);

    const byPerson = await audit('?q=Hannah%20Head');
    expect(byPerson.total).toBeGreaterThan(0);
    expect(byPerson.entries.every((entry) => entry.actor_name === 'Hannah Head')).toBe(true);

    const ticket = (await audit('?type=tickets')).entries[0];
    const byTicket = await audit(`?q=${encodeURIComponent(ticket.ticket_code)}`);
    expect(byTicket.total).toBeGreaterThan(0);
    expect(byTicket.entries.every((entry) => entry.ticket_code === ticket.ticket_code)).toBe(true);
  });

  test('filters by date and pages newest first', async () => {
    for (let i = 0; i < 55; i += 1) {
      db.run("INSERT INTO audit_log (actor_id, action, created_at) VALUES (?, 'login', ?)", [
        ids.head,
        new Date(Date.UTC(2020, 0, 1, 0, i)).toISOString(),
      ]);
    }
    const range = '?from=2020-01-01T00:00:00.000Z&to=2020-01-01T00:54:00.000Z';
    const first = await audit(range);
    expect(first).toMatchObject({ total: 54, page: 1, pages: 2 }); // "to" is exclusive
    expect(first.entries).toHaveLength(50);
    expect(first.entries[0].created_at).toBe('2020-01-01T00:53:00.000Z');
    const last = await audit(`${range}&page=99`);
    expect(last.page).toBe(2);
    expect(last.entries).toHaveLength(4);
  });

  test('rejects bad filters', async () => {
    for (const query of ['type=nope', 'user=abc', 'from=notadate']) {
      // eslint-disable-next-line no-await-in-loop
      expect((await request(app).get(`/api/audit?${query}`).set(as('head'))).status).toBe(400);
    }
  });
});

describe('user management (IT head)', () => {
  test('creates a user and rejects duplicates', async () => {
    const body = { name: 'New Person', email: 'new@test.local', password: 'Welcome123', role: 'staff' };
    const res = await request(app).post('/api/users').set(as('head')).send(body);
    expect(res.status).toBe(201);
    expect((await request(app).post('/api/users').set(as('head')).send(body)).status).toBe(409);
  });

  test('disabled users cannot log in', async () => {
    const list = await request(app).get('/api/users').set(as('head'));
    const user = list.body.users.find((u) => u.email === 'new@test.local');
    await request(app).patch(`/api/users/${user.id}`).set(as('head')).send({ active: false });
    const res = await request(app).post('/api/auth/login').send({ email: 'new@test.local', password: 'Welcome123' });
    expect(res.status).toBe(401);
  });

  test('head cannot disable themselves', async () => {
    const res = await request(app).patch(`/api/users/${ids.head}`).set(as('head')).send({ active: false });
    expect(res.status).toBe(400);
  });
});

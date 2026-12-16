const request = require('supertest');
const config = require('../src/config');
const db = require('../src/db');
const createApp = require('../src/app');
const users = require('../src/services/userService');
const notifier = require('../src/services/notifier');
const gmail = require('../src/integrations/gmail');
const emailjs = require('../src/integrations/emailjs');
const mailer = require('../src/services/mailer');
const email = require('../src/services/emailNotifications');

// Nothing is really e-mailed: tests use a fake Gmail connection and a fake fetch for EmailJS.
const original = {
  fetch: global.fetch,
  gmailUser: config.gmailUser,
  gmailAppPassword: config.gmailAppPassword,
  emailjsServiceId: config.emailjsServiceId,
  emailjsTemplateId: config.emailjsTemplateId,
  emailjsPublicKey: config.emailjsPublicKey,
  emailjsPrivateKey: config.emailjsPrivateKey,
  appUrl: config.appUrl,
};

let app;
let fake;
const tokens = {};
const ids = {};
const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
const flush = () => new Promise((resolve) => setImmediate(resolve));

function gmailIsSetUp() {
  config.gmailUser = 'helpdesk.team@gmail.com';
  config.gmailAppPassword = 'abcdefghijklmnop';
}

function emailjsIsSetUp() {
  Object.assign(config, {
    emailjsServiceId: 'service_gmail',
    emailjsTemplateId: 'template_assign',
    emailjsPublicKey: 'public-key',
    emailjsPrivateKey: 'private-key',
  });
}

const emailjsIsOff = () =>
  Object.assign(config, { emailjsServiceId: '', emailjsTemplateId: '', emailjsPublicKey: '', emailjsPrivateKey: '' });

const gmailIsOff = () => Object.assign(config, { gmailUser: '', gmailAppPassword: '' });
const reply = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text });

async function newTicket(title = 'Laptop will not start') {
  const res = await request(app).post('/api/tickets').set(as('staff')).send({
    title,
    description: 'The screen stays black after pressing the power button.',
    category: 'Hardware',
    priority: 'high',
  });
  return res.body.ticket.id;
}

const assign = (ticketId, by, to) =>
  request(app).patch(`/api/tickets/${ticketId}/assign`).set(as(by)).send({ assigneeId: ids[to] });

beforeAll(async () => {
  await db.init(':memory:');
  app = createApp();
  const people = [
    ['head', 'Hannah Head', 'hannah.head@company.ph', 'head'],
    ['tech', 'Tom Tech', 'tom.tech@company.ph', 'technician'],
    ['tech2', 'Tina Tech', 'tina.tech@company.ph', 'technician'],
    ['sample', 'Sample Tech', 'tech1@helpdesk.local', 'technician'],
    ['staff', 'Sam Staff', 'sam.staff@company.ph', 'staff'],
  ];
  for (const [key, name, address, role] of people) {
    // eslint-disable-next-line no-await-in-loop
    const u = await users.createUser({ name, email: address, role, department: 'Accounting', password: 'Password1!' });
    ids[key] = u.id;
    // eslint-disable-next-line no-await-in-loop
    const res = await request(app).post('/api/auth/login').send({ email: address, password: 'Password1!' });
    tokens[key] = res.body.token;
  }
});

beforeEach(() => {
  gmailIsSetUp();
  emailjsIsOff();
  global.fetch = jest.fn().mockResolvedValue(reply(200, 'OK'));
  config.appUrl = 'https://helpdesk.example.com';
  fake = { sendMail: jest.fn().mockResolvedValue({ messageId: '<1@gmail>' }) };
  gmail.useTransport(fake);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  notifier.removeAllListeners('ticket:assigned');
  global.fetch = original.fetch;
  jest.restoreAllMocks();
});

afterAll(() => {
  Object.assign(config, original);
  gmail.useTransport(null);
  db.close();
});

describe('assignment e-mail content', () => {
  const ticket = {
    id: 7,
    code: 'HD-00007',
    title: 'Printer\r\noffline',
    description: 'The 2nd floor printer shows offline.',
    category: 'Printer',
    priority: 'critical',
    requester_name: 'Sam Staff',
    requester_department: 'Accounting',
    assignee_name: 'Tom Tech',
    assignee_email: 'tom.tech@company.ph',
    // 10 Dec 2026 10:00 and 13:00 in Manila
    response_due_at: '2026-12-10T02:00:00.000Z',
    resolution_due_at: '2026-12-10T05:00:00.000Z',
  };

  test('tells the technician what the ticket is, when it is due and where to open it', () => {
    const mail = email.assignmentEmail(ticket);
    expect(mail.to).toBe('tom.tech@company.ph');
    expect(mail.subject).toBe('[HD-00007] Assigned to you: Printer offline (Critical)');
    expect(mail.text).toContain('Hi Tom Tech,');
    expect(mail.text).toContain('Requested by: Sam Staff (Accounting)');
    expect(mail.text).toContain('Respond by:   2026-12-10 10:00');
    expect(mail.text).toContain('Resolve by:   2026-12-10 13:00');
    expect(mail.text).toContain('The 2nd floor printer shows offline.');
    expect(mail.text).toContain('Open the ticket: https://helpdesk.example.com/ticket?id=7');
  });

  test('a line break in the title cannot add lines to the subject', () => {
    expect(email.assignmentEmail(ticket).subject).not.toMatch(/[\r\n]/);
  });
});

describe('sending when a ticket is assigned', () => {
  test('IT head assigns a ticket → the technician gets one e-mail from the help desk Gmail', async () => {
    expect(email.register()).toBe(true);
    const ticketId = await newTicket();
    const res = await assign(ticketId, 'head', 'tech');
    expect(res.status).toBe(200);

    expect(fake.sendMail).toHaveBeenCalledTimes(1);
    const sent = fake.sendMail.mock.calls[0][0];
    expect(sent.from).toEqual({ name: 'IT Help Desk', address: 'helpdesk.team@gmail.com' });
    expect(sent.to).toBe('tom.tech@company.ph');
    expect(sent.subject).toContain(res.body.ticket.code);
    expect(sent.text).toContain(`/ticket?id=${ticketId}`);
  });

  test('reassigning e-mails the new technician', async () => {
    email.register();
    const ticketId = await newTicket();
    await assign(ticketId, 'head', 'tech');
    await assign(ticketId, 'head', 'tech2');
    expect(fake.sendMail).toHaveBeenCalledTimes(2);
    expect(fake.sendMail.mock.calls[1][0].to).toBe('tina.tech@company.ph');
  });

  test('a technician who takes a ticket themselves gets no e-mail', async () => {
    email.register();
    const ticketId = await newTicket();
    const res = await assign(ticketId, 'tech', 'tech');
    expect(res.status).toBe(200);
    expect(fake.sendMail).not.toHaveBeenCalled();
  });

  test('sample addresses such as tech1@helpdesk.local are skipped', async () => {
    email.register();
    const ticketId = await newTicket();
    expect((await assign(ticketId, 'head', 'sample')).status).toBe(200);
    expect(fake.sendMail).not.toHaveBeenCalled();
  });

  test('if Gmail fails, the ticket is still assigned and the error is only logged', async () => {
    fake.sendMail.mockRejectedValue(new Error('Invalid login: 535 Username and Password not accepted'));
    email.register();
    const ticketId = await newTicket();
    const res = await assign(ticketId, 'head', 'tech');
    await flush();

    expect(res.status).toBe(200);
    expect(res.body.ticket.assignee_id).toBe(ids.tech);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('could not send to tom.tech@company.ph'));
  });

  test('a slow Gmail does not slow down assigning', async () => {
    fake.sendMail.mockReturnValue(new Promise(() => {})); // never answers
    email.register();
    const ticketId = await newTicket();
    const res = await assign(ticketId, 'head', 'tech');
    expect(res.status).toBe(200);
    expect(fake.sendMail).toHaveBeenCalledTimes(1);
  });

  test('notifyAssignment reports sent, skipped or failed and never throws', async () => {
    const ticketId = await newTicket();
    const { body } = await assign(ticketId, 'head', 'tech');
    await expect(email.notifyAssignment(body.ticket)).resolves.toBe('sent');
    fake.sendMail.mockRejectedValue(new Error('Connection timeout'));
    await expect(email.notifyAssignment(body.ticket)).resolves.toBe('failed');
    config.gmailUser = '';
    await expect(email.notifyAssignment(body.ticket)).resolves.toBe('skipped');
  });
});

describe('IT head contacts the assigned technician', () => {
  async function assignedTicket(title) {
    const ticketId = await newTicket(title);
    await assign(ticketId, 'head', 'tech');
    return ticketId;
  }

  test('sends through the configured mailer with a fixed recipient and ticket subject', async () => {
    const ticketId = await assignedTicket('Printer\r\noffline');
    const res = await request(app)
      .post(`/api/tickets/${ticketId}/contact-technician`)
      .set(as('head'))
      .send({ message: 'Please check the printer connection.' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sent: true, via: 'Gmail' });
    expect(fake.sendMail).toHaveBeenCalledTimes(1);
    expect(fake.sendMail.mock.calls[0][0]).toMatchObject({
      to: 'tom.tech@company.ph',
      subject: `Re: [HD-${String(ticketId).padStart(5, '0')}] Printer offline`,
    });
    expect(fake.sendMail.mock.calls[0][0].text).toContain('Message from Hannah Head (IT Head):');
    expect(fake.sendMail.mock.calls[0][0].text).toContain('Please check the printer connection.');
    expect(fake.sendMail.mock.calls[0][0].text).toContain(`/ticket?id=${ticketId}`);

    const history = (await request(app).get(`/api/tickets/${ticketId}`).set(as('head'))).body.ticket.history;
    expect(history[history.length - 1]).toMatchObject({
      action: 'technician_contacted',
      actor_id: ids.head,
      note: 'E-mailed the assigned technician',
    });
  });

  test('only the IT head may send a technician message', async () => {
    const ticketId = await assignedTicket();
    const res = await request(app)
      .post(`/api/tickets/${ticketId}/contact-technician`)
      .set(as('tech'))
      .send({ message: 'Please take a look.' });

    expect(res.status).toBe(403);
    expect(fake.sendMail).not.toHaveBeenCalled();
  });

  test('requires an assigned technician and a non-empty message', async () => {
    const ticketId = await newTicket();
    const noAssignee = await request(app)
      .post(`/api/tickets/${ticketId}/contact-technician`)
      .set(as('head'))
      .send({ message: 'Please take a look.' });
    expect(noAssignee.status).toBe(409);

    await assign(ticketId, 'head', 'tech');
    const noMessage = await request(app)
      .post(`/api/tickets/${ticketId}/contact-technician`)
      .set(as('head'))
      .send({ message: '  ' });
    expect(noMessage.status).toBe(400);
    expect(fake.sendMail).not.toHaveBeenCalled();
  });

  test('reports missing mail configuration and provider failures', async () => {
    const ticketId = await assignedTicket();
    gmailIsOff();
    emailjsIsOff();
    const unconfigured = await request(app)
      .post(`/api/tickets/${ticketId}/contact-technician`)
      .set(as('head'))
      .send({ message: 'Please take a look.' });
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body.error).toContain('Set up Gmail or EmailJS in Render settings');

    gmailIsSetUp();
    fake.sendMail.mockRejectedValue(new Error('SMTP unavailable'));
    const failed = await request(app)
      .post(`/api/tickets/${ticketId}/contact-technician`)
      .set(as('head'))
      .send({ message: 'Please take a look.' });
    expect(failed.status).toBe(502);
    expect(failed.body.error).toContain('Email could not be delivered');
    expect(failed.body.error).toContain('Render logs');
    expect(fake.sendMail).toHaveBeenCalledTimes(1);
  });
});

describe('EmailJS', () => {
  const mail = { to: 'tom.tech@company.ph', subject: '[HD-00007] Assigned to you', text: 'Hi Tom' };

  test('sends the e-mail through the EmailJS API with the template variables and keys', async () => {
    emailjsIsSetUp();
    await expect(emailjs.sendMail(mail)).resolves.toEqual({ status: 200 });

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.emailjs.com/api/v1.0/email/send');
    expect(options.method).toBe('POST');
    expect(options.signal).toBeDefined(); // gives up instead of hanging
    expect(JSON.parse(options.body)).toEqual({
      service_id: 'service_gmail',
      template_id: 'template_assign',
      user_id: 'public-key',
      accessToken: 'private-key',
      template_params: {
        to_email: 'tom.tech@company.ph',
        subject: '[HD-00007] Assigned to you',
        message: 'Hi Tom',
        from_name: 'IT Help Desk',
      },
    });
  });

  test('the private key is optional', async () => {
    emailjsIsSetUp();
    config.emailjsPrivateKey = '';
    expect(emailjs.isConfigured()).toBe(true);
    await emailjs.sendMail(mail);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).not.toHaveProperty('accessToken');
  });

  test("EmailJS's error message is passed on when it refuses an e-mail", async () => {
    emailjsIsSetUp();
    global.fetch.mockResolvedValue(reply(403, 'API calls are disabled for non-browser applications'));
    await expect(emailjs.sendMail(mail)).rejects.toThrow(
      'EmailJS answered 403: API calls are disabled for non-browser applications'
    );
  });

  test('needs a service ID, template ID and public key', () => {
    config.emailjsServiceId = 'service_gmail';
    config.emailjsTemplateId = 'template_assign';
    expect(emailjs.isConfigured()).toBe(false);
    config.emailjsPublicKey = 'public-key';
    expect(emailjs.isConfigured()).toBe(true);
  });
});

describe('Gmail first, EmailJS as backup', () => {
  const mail = { to: 'tom.tech@company.ph', subject: 'Test', text: 'Hi' };

  test('with both set up, Gmail is used and EmailJS is not called', async () => {
    emailjsIsSetUp();
    expect(mailer.services()).toEqual(['Gmail', 'EmailJS']);
    await expect(mailer.send(mail)).resolves.toBe('Gmail');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('when Gmail cannot connect (blocked ports), EmailJS sends it instead', async () => {
    emailjsIsSetUp();
    fake.sendMail.mockRejectedValue(new Error('Connection timeout'));
    await expect(mailer.send(mail)).resolves.toBe('EmailJS');
    expect(fake.sendMail).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('when both fail, the error names both', async () => {
    emailjsIsSetUp();
    fake.sendMail.mockRejectedValue(new Error('Connection timeout'));
    global.fetch.mockRejectedValue(new Error('fetch failed'));
    await expect(mailer.send(mail)).rejects.toThrow('Gmail: Connection timeout; EmailJS: fetch failed');
  });

  test('with only EmailJS set up (e.g. Render free plan), Gmail is never tried', async () => {
    gmailIsOff();
    emailjsIsSetUp();
    expect(mailer.services()).toEqual(['EmailJS']);
    await expect(mailer.send(mail)).resolves.toBe('EmailJS');
    expect(fake.sendMail).not.toHaveBeenCalled();
  });

  test('assigning a ticket on a host that blocks Gmail still e-mails the technician', async () => {
    emailjsIsSetUp();
    fake.sendMail.mockRejectedValue(new Error('Connection timeout'));
    email.register();
    const ticketId = await newTicket();
    const res = await assign(ticketId, 'head', 'tech');
    await flush();
    await flush();

    expect(res.status).toBe(200);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).template_params.to_email).toBe('tom.tech@company.ph');
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('sent to tom.tech@company.ph (via EmailJS)'));
  });
});

describe('when no e-mail service is set up', () => {
  test('e-mails are off and assigning works as before', async () => {
    gmailIsOff();
    expect(email.register()).toBe(false);
    expect(notifier.listenerCount('ticket:assigned')).toBe(0);

    const ticketId = await newTicket();
    expect((await assign(ticketId, 'head', 'tech')).status).toBe(200);
    expect(fake.sendMail).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('settings come from .env; spaces in the App Password are removed', () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      GMAIL_USER: ' helpdesk.team@gmail.com ',
      GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
      APP_URL: 'https://helpdesk.example.com/',
    });
    try {
      jest.isolateModules(() => {
        const fresh = require('../src/config');
        expect(fresh.gmailUser).toBe('helpdesk.team@gmail.com');
        expect(fresh.gmailAppPassword).toBe('abcdefghijklmnop');
        expect(fresh.appUrl).toBe('https://helpdesk.example.com');
        expect(fresh.emailFromName).toBe('IT Help Desk');
      });
    } finally {
      process.env = saved;
    }
  });
});

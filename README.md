# CS-11 · IT Help Desk Ticketing System with Response-Time Tracking

**Live demo:** [IT Help Desk](https://it-help-desk-c854.onrender.com)
(public, test-only: do not enter real or sensitive information)

**Problem:** Office IT problems are reported through chat messages that get buried, and nobody knows
how long each problem took to fix.

**Solution:** A web-based help desk where office staff submit tickets with a priority, the IT head
assigns them to technicians, every status change is logged, and the system measures **first-response
time** and **resolution time** against SLA targets, with an **overdue ticket report**.

| | |
|---|---|
| **Users** | Office staff, IT technicians, IT head |
| **Stack** | Node.js, Express 5, SQLite (sql.js), Tailwind CSS, Chart.js, Jest + Supertest |
| **Topics** | Date computations, functions, callbacks, async operations, middleware, REST API |
| **Architecture** | [System architecture diagram](SYSTEM-ARCHITECTURE.md) |

---

## Quick start (local)

```bash
npm install
npm start               # http://localhost:3000
npm test                # 113 Jest + Supertest tests
```

On first start the database is created and filled with demo data (`SEED_DEMO=true`).

**These demo accounts are public and for testing only.** Never use them or their passwords for real data.

| Role | Email | Password |
|---|---|---|
| IT head | head@helpdesk.local | Head@12345 |
| Technician | tech1@helpdesk.local (also tech2, tech3) | Tech@12345 |
| Office staff | staff1@helpdesk.local (also staff2–4) | Staff@12345 |

`npm run reset-db` deletes the database and recreates the demo data.

---

## Deploying on Render

Create a **Web Service** from this repository with these settings:

| Setting | Value |
|---|---|
| Runtime | Node |
| Node version | 22 (set `NODE_VERSION=22`; `package.json` requires 18 or later) |
| Build command | `npm install && npm run build` |
| Start command | `npm start` |

Environment variables (see [.env.example](.env.example)):

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `JWT_SECRET` | a long random string; keep it private |
| `SEED_DEMO` | `true` for a public demo, `false` for real use |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | set your own when `SEED_DEMO=false` |
| `DB_PATH` | only with a persistent disk: a file under its mount path |
| `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `APP_URL` | optional, to e-mail technicians; use EmailJS here because the free plan blocks Gmail (see [E-mail to technicians](#e-mail-to-technicians)) |

Do not set `PORT`; Render provides it.

**Data persistence:** Render's filesystem is ephemeral by default, so the SQLite database
(including new tickets and users) can be lost on redeploy or restart. To keep it, attach a
[persistent disk](https://render.com/docs/disks) (paid services only) and point `DB_PATH` to it,
for example `/var/data/helpdesk.db` for a disk mounted at `/var/data`.

---

## Features

**Office staff**
- Submit a ticket with title, category, priority (Low / Medium / High / Critical) and details
- See the SLA targets before submitting
- Follow their tickets: status, assignee, full history, time to response/resolution
- Comment, cancel an unworked ticket, confirm a fix or reopen a resolved ticket

**IT technicians**
- Queue of all tickets with filters (status, priority, assignee, overdue, search by `HD-00012`)
- Take unassigned tickets, move them through *In Progress → On Hold → Resolved*
- Dashboard and overdue report

**IT head**
- Everything technicians can do, plus assign/reassign to any technician and change priority
  (SLA due dates are recalculated)
- Dashboard: KPIs, created-vs-resolved trend, status breakdown, average response/resolution vs
  target per priority, technician performance
- Overdue ticket report with CSV export
- User management (add, edit role/department, reset password, disable, filter by role and department)
- Audit log: ticket activity, logins (including failed ones), account changes and CSV exports, with
  filters by activity, person and date. Read-only; passwords, IP addresses and unknown emails typed
  at login are never stored

### Ticket workflow

```
open ──assign──▶ assigned ──▶ in_progress ◀──▶ on_hold
  │                 │              │               │
  └──cancel──▶ closed ◀──confirm── resolved ◀──────┘
                                     │
                                     └──reopen──▶ in_progress
```

### How times are measured

| Timestamp | Set when |
|---|---|
| `created_at` | ticket submitted |
| `assigned_at` | first assignment |
| `first_response_at` | first action by IT on the ticket (status change or comment). Assignment alone does **not** count. |
| `resolved_at` | marked resolved (cleared if reopened) |
| `closed_at` | requester confirms, or ticket cancelled |

- **Response time** = `first_response_at − created_at`
- **Resolution time** = `resolved_at − created_at`
- **Overdue** = still active and past `response_due_at` (no response yet) or `resolution_due_at`

SLA targets (`src/utils/sla.js`):

| Priority | Response | Resolution (24/7 clock) | Resolution (business hours) |
|---|---|---|---|
| Critical | 1 h | 4 h | 4 business hours |
| High | 4 h (2 h business) | 1 day | 1 business day |
| Medium | 8 h (4 h business) | 3 days | 3 business days |
| Low | 24 h (1 business day) | 5 days | 5 business days |

Set `SLA_MODE=business` to count only office hours (default Mon–Fri 08:00–17:00, Asia/Manila).
A ticket filed Friday 16:00 with a 2-hour target is then due **Monday 09:00**.

#### Public holidays

In business mode the clock also skips public holidays, downloaded from the free
[Nager.Date API](https://date.nager.at) (`HOLIDAY_COUNTRY`, default `PH`). A ticket filed
Wednesday 23 December 2026 at 16:00 with a 2-hour target is due **Monday 28 December 09:00**,
because 24 and 25 December are holidays. In calendar (24/7) mode holidays do not matter, so nothing
is downloaded.

| Situation | What happens |
|---|---|
| Normal | last, this and next year are loaded at start-up and refreshed daily |
| API down | the app uses the last list, saved as `holidays.json` next to the database, and retries every 10 minutes |
| API down and nothing saved yet | the app still runs; holidays count as working days until a retry succeeds |

Due dates are stored when a ticket is filed, so a holiday list loaded later does not move the due
dates of existing tickets (changing the priority recalculates them). Only nationwide holidays listed
by Nager.Date are skipped; check the list at `GET /api/holidays`, because late proclamations
(for example Eid) can be missing.

A background job (`src/services/overdueMonitor.js`) checks every minute and writes an
**SLA alert** into the ticket history the first time a target is missed.

### E-mail to technicians

When a ticket is assigned, the technician gets an e-mail with the ticket code, title, priority,
requester, respond-by and resolve-by times, and a link to the ticket. E-mails are off until you set
up one or both of these free services in `.env` (never commit `.env`, and never put real values in
`.env.example`):

On a ticket page, the IT head can also send a message directly to its assigned technician. The
message is sent through the configured service with a `Re:` subject and recorded in the ticket
history. The API accepts only the message; recipient and subject are taken from the ticket.

| Service | Free limit | Settings | Works on Render free plan? |
|---|---|---|---|
| Gmail with [Nodemailer](https://nodemailer.com) | about 500 a day | `GMAIL_USER`, `GMAIL_APP_PASSWORD` | no, the ports it needs are blocked |
| [EmailJS](https://www.emailjs.com) REST API | about 200 a month | `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY` | yes, it uses normal HTTPS |

With both set up, Gmail is tried first and EmailJS is the backup when Gmail fails. Also set `APP_URL`
so the link in the e-mail opens your site. After a restart the log shows which services are used,
for example `[email] Technicians are e-mailed when a ticket is assigned (Gmail, then EmailJS).`

**Gmail:** turn on **2-Step Verification** for the account, then create an **App Password**
(Google Account → Security → App passwords). It is a 16-letter code, not the normal Gmail password.

**EmailJS:** create a free account at emailjs.com, then:

1. *Email Services → Add New Service → Gmail*, and connect the help desk Gmail account.
2. *Email Templates → Create New Template*, and set **To Email** to `{{to_email}}`, **Subject** to
   `{{subject}}`, **From Name** to `{{from_name}}` and the content to `{{message}}`.
3. *Account → Security*: turn on **Allow EmailJS API for non-browser applications** (otherwise
   EmailJS refuses requests from the server). Turning on strict mode as well is recommended.
4. Copy the service ID, template ID, and the public and private keys (*Account → General*) into `.env`.

| Situation | What happens |
|---|---|
| IT head assigns or reassigns a ticket | the new technician gets one e-mail |
| A technician takes a ticket themselves | no e-mail (they already know) |
| Sample address such as `tech1@helpdesk.local` | skipped, because it cannot receive mail; give a technician a real address to try it |
| Gmail fails (down, wrong password, ports blocked) | EmailJS sends it, if EmailJS is set up |
| Every service fails | the ticket is still assigned; the errors are written to the log |

**Render's free web services block the ports Gmail uses** (465 and 587), so on Render's free plan set
up EmailJS and leave the Gmail settings empty. Gmail works locally and on paid Render instances.

---

## Project structure

```
server.js                    entry file (Hostinger "Entry file")
src/
  app.js                     Express app: security headers, JSON, static files, routes
  config.js                  environment variables
  db.js                      SQLite (sql.js) wrapper: init, all/get/run, transactions, atomic save
  seed.js                    demo data / first admin
  validators.js              request-body validation
  middleware/
    auth.js                  JWT authenticate + requireRole(...roles)
    common.js                request logger, validate(), 404, error handler
  routes/index.js            REST API
  integrations/
    nagerDate.js             Nager.Date public-holiday API client
    gmail.js                 sends e-mail through Gmail (Nodemailer)
    emailjs.js               sends e-mail through the EmailJS REST API
  services/
    ticketService.js         workflow rules, timestamps, history
    reportService.js         dashboard stats, overdue report, CSV
    overdueMonitor.js        periodic SLA breach scan (setInterval + callbacks)
    holidayService.js        holiday list: daily refresh, saved copy, API-failure fallback
    auditService.js          audit log: logins, account changes, exports + ticket history
    userService.js           users, bcrypt hashing (async)
    notifier.js              EventEmitter for callbacks (email/SMS hooks go here)
    emailNotifications.js    e-mails a technician when a ticket is assigned to them
    mailer.js                tries Gmail first, then EmailJS as a backup
  utils/
    time.js                  date computations (durations, business hours, time zones)
    sla.js                   SLA targets, due dates, breach evaluation
  styles/input.css           Tailwind source
public/                      front-end pages (HTML + ES modules), built CSS, Chart.js
tests/                       Jest + Supertest
```

### Where each topic appears

| Topic | Examples |
|---|---|
| **Date computations** | `utils/time.js` – `diffMinutes`, `addBusinessMinutes`, `businessMinutesBetween`, `formatDuration`, `lastNDays`; `utils/sla.js` – due dates and overdue minutes |
| **Functions** | Pure, tested helpers; higher-order `requireRole(...roles)` and `validate(validator)` return middleware |
| **Callbacks** | `jwt.verify(token, secret, (err, payload) => …)`, `notifier.on('ticket:overdue', cb)`, `res.on('finish', cb)`, `setInterval` monitor, array callbacks (`map/filter/reduce`) |
| **Async operations** | `async/await` start-up (`db.init` loads WebAssembly), `bcrypt.hash/compare`, `Promise.all` on the front end, `fetch` |
| **Middleware** | helmet, JSON parser, cookie parser, request logger, `authenticate`, `requireRole`, `validate`, rate limiter, 404 and error handler |
| **REST API** | see below |

---

## REST API

All endpoints are under `/api`, return JSON, and (except login/health) need the session cookie
or `Authorization: Bearer <token>`.

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | `/auth/login` | public | `{email, password}` → cookie + token |
| POST | `/auth/logout` | any | clear cookie |
| GET | `/auth/me` | any | current user |
| GET | `/health` | public | status check |
| GET | `/meta` | any | categories, priorities, statuses, SLA targets |
| GET | `/holidays` | any | holidays skipped by the SLA clock: `{enabled, country, source, updatedAt, holidays: [{date, name}]}`; `source` is `api`, `cache` or `none` |
| GET | `/tickets` | any | list (`status`, `priority`, `category`, `assignee=me\|unassigned\|id`, `q`, `overdue=true`) |
| POST | `/tickets` | staff | `{title, description, category, priority}` |
| GET | `/tickets/:id` | owner / IT | ticket + history + SLA |
| PATCH | `/tickets/:id/assign` | IT | `{assigneeId}` |
| PATCH | `/tickets/:id/status` | depends | `{status, note}` |
| PATCH | `/tickets/:id/priority` | head | `{priority}` |
| POST | `/tickets/:id/comments` | owner / IT | `{note}` |
| GET | `/users/assignable` | IT | technicians + heads |
| GET / POST | `/users` | head | list / create |
| PATCH | `/users/:id` | head | update, reset password, disable |
| GET | `/reports/summary` | IT | dashboard statistics |
| GET | `/reports/overdue` | IT | overdue tickets (`?format=csv` to download) |
| GET | `/audit` | head | audit log, newest first, 50 per page (`type=tickets\|logins\|accounts\|reports`, `user`, `from`, `to`, `page`) |

Example:

```bash
TOKEN=$(curl -s -X POST localhost:3000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"staff1@helpdesk.local","password":"Staff@12345"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

curl -X POST localhost:3000/api/tickets -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Printer jam","description":"2nd floor","category":"Printer","priority":"medium"}'
```

---

## Changing the styles

The compiled CSS is committed so the server needs no build step. After editing HTML classes or
`src/styles/input.css`, rebuild it:

```bash
npm run build:css      # or: npm run watch:css
```

## Configuration

See [.env.example](.env.example) for every setting (JWT secret, database path, demo data,
SLA mode, office hours, time-zone offset, holiday country, overdue scan interval, Gmail and EmailJS e-mail).


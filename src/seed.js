'use strict';
/**
 * First-run data. When the database has no users:
 *  - SEED_DEMO=true  → demo accounts + ~32 realistic tickets from the last two weeks
 *  - SEED_DEMO=false → a single IT head account from ADMIN_EMAIL / ADMIN_PASSWORD
 */
const db = require('./db');
const config = require('./config');
const time = require('./utils/time');
const sla = require('./utils/sla');
const users = require('./services/userService');
const tickets = require('./services/ticketService');

const DEMO_PASSWORDS = { head: 'Head@12345', technician: 'Tech@12345', staff: 'Staff@12345' };

const DEMO_USERS = [
  { name: 'Maria Santos', email: 'head@helpdesk.local', role: 'head', department: 'IT' },
  { name: 'Juan Dela Cruz', email: 'tech1@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Ana Reyes', email: 'tech2@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Paolo Garcia', email: 'tech3@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Liza Mendoza', email: 'staff1@helpdesk.local', role: 'staff', department: 'Accounting' },
  { name: 'Mark Villanueva', email: 'staff2@helpdesk.local', role: 'staff', department: 'Human Resources' },
  { name: 'Grace Tan', email: 'staff3@helpdesk.local', role: 'staff', department: 'Sales' },
  { name: 'Ramon Cruz', email: 'staff4@helpdesk.local', role: 'staff', department: 'Admin' },
  { name: 'Carlo Bautista', email: 'tech4@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Miguel Torres', email: 'tech5@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Kristine Ramos', email: 'tech6@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Joshua Fernandez', email: 'tech7@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Angela Castillo', email: 'tech8@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Bryan Domingo', email: 'tech9@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Nicole Aguilar', email: 'tech10@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Kevin Santiago', email: 'tech11@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Patricia Lim', email: 'tech12@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Adrian Morales', email: 'tech13@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Camille Rosales', email: 'tech14@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Jerome Padilla', email: 'tech15@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Trisha Gutierrez', email: 'tech16@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Dennis Marquez', email: 'tech17@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Hazel Cortez', email: 'tech18@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Francis Espino', email: 'tech19@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Bianca Rivera', email: 'tech20@helpdesk.local', role: 'technician', department: 'IT' },
  { name: 'Jenny Flores', email: 'staff5@helpdesk.local', role: 'staff', department: 'Finance' },
  { name: 'Arnold Macaraeg', email: 'staff6@helpdesk.local', role: 'staff', department: 'Marketing' },
  { name: 'Sheila Magno', email: 'staff7@helpdesk.local', role: 'staff', department: 'Operations' },
  { name: 'Dindo Alvarez', email: 'staff8@helpdesk.local', role: 'staff', department: 'Records' },
  { name: 'Katrina Yap', email: 'staff9@helpdesk.local', role: 'staff', department: 'Accounting' },
  { name: 'Leo Buenaventura', email: 'staff10@helpdesk.local', role: 'staff', department: 'Human Resources' },
  { name: 'Maricel Ignacio', email: 'staff11@helpdesk.local', role: 'staff', department: 'Sales' },
  { name: 'Oscar Panganiban', email: 'staff12@helpdesk.local', role: 'staff', department: 'Admin' },
  { name: 'Rhea Santillan', email: 'staff13@helpdesk.local', role: 'staff', department: 'Finance' },
  { name: 'Gilbert Cordero', email: 'staff14@helpdesk.local', role: 'staff', department: 'Marketing' },
  { name: 'Vanessa Luna', email: 'staff15@helpdesk.local', role: 'staff', department: 'Operations' },
  { name: 'Noel Abad', email: 'staff16@helpdesk.local', role: 'staff', department: 'Records' },
  { name: 'Diana Sarmiento', email: 'staff17@helpdesk.local', role: 'staff', department: 'Accounting' },
  { name: 'Harold Quinto', email: 'staff18@helpdesk.local', role: 'staff', department: 'Human Resources' },
  { name: 'Melissa Arroyo', email: 'staff19@helpdesk.local', role: 'staff', department: 'Sales' },
  { name: 'Jason Trinidad', email: 'staff20@helpdesk.local', role: 'staff', department: 'Admin' },
];

const SAMPLE_ISSUES = [
  ['Laptop will not turn on', 'Hardware', 'My laptop shows a black screen and the power light blinks orange.'],
  ['Cannot connect to office Wi-Fi', 'Network / Internet', 'The "Office-5G" network keeps saying "Can\'t connect to this network".'],
  ['Outlook keeps asking for password', 'Email', 'Outlook prompts for my password every few minutes even after I enter it.'],
  ['Printer on 2nd floor jammed', 'Printer', 'The shared printer near HR shows "Paper jam in tray 2" but there is no paper stuck.'],
  ['Need access to shared Finance drive', 'Account / Access', 'Please give me read/write access to \\\\fileserver\\Finance for the audit.'],
  ['Excel crashes when opening large file', 'Software', 'Excel closes without warning when I open the monthly sales workbook (45 MB).'],
  ['Internet very slow in Accounting', 'Network / Internet', 'Web pages take more than 30 seconds to load since this morning.'],
  ['Request: install Adobe Acrobat Pro', 'Software', 'I need to edit and sign PDF contracts. Manager has approved the license.'],
  ['Monitor flickering', 'Hardware', 'The second monitor flickers and goes black for a second every few minutes.'],
  ['Locked out of my account', 'Account / Access', 'I entered the wrong password too many times and now I cannot log in.'],
  ['Emails not syncing on phone', 'Email', 'Company email on my phone stopped syncing yesterday afternoon.'],
  ['VPN disconnects every 10 minutes', 'Network / Internet', 'Working from home and the VPN drops repeatedly, losing my session.'],
  ['Keyboard keys not working', 'Hardware', 'The E, R and T keys on my keyboard do not respond.'],
  ['Payroll system shows error 500', 'Software', 'The payroll web app shows "Internal Server Error" when I submit timesheets. Payroll cut-off is today.'],
  ['New hire laptop setup', 'Other', 'New employee starts Monday in Sales. Please prepare a laptop and accounts.'],
  ['Scanner not sending to email', 'Printer', 'Scan-to-email on the lobby copier fails with "SMTP error".'],
  ['Teams meeting has no audio', 'Software', 'In Teams calls nobody can hear me although the headset works elsewhere.'],
  ['Shared calendar not visible', 'Email', 'I can no longer see the conference room calendar in Outlook.'],
  ['Server room AC alarm', 'Other', 'Temperature alarm is beeping in the server room.'],
  ['Password reset for POS terminal', 'Account / Access', 'Cashier 3 cannot log in to the POS terminal.'],
];

/** Small deterministic random generator so the demo data is the same each time. */
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickPriority(r) {
  if (r < 0.12) return 'critical';
  if (r < 0.37) return 'high';
  if (r < 0.77) return 'medium';
  return 'low';
}

async function createDemoUsers() {
  const created = [];
  for (const u of DEMO_USERS) {
    // eslint-disable-next-line no-await-in-loop
    created.push(await users.createUser({ ...u, password: DEMO_PASSWORDS[u.role] }));
  }
  return created;
}

function createDemoTickets(people, now = new Date()) {
  const rand = mulberry32(20261207);
  const head = people.find((p) => p.role === 'head');
  const techs = people.filter((p) => p.role === 'technician');
  const staff = people.filter((p) => p.role === 'staff');
  const nowMs = now.getTime();
  const iso = (ms) => new Date(ms).toISOString();
  const MIN = time.MINUTE;

  const plans = [];
  for (let i = 0; i < 32; i += 1) {
    // Spread creation times over the last 14 days; the newest few are very recent.
    const ageMinutes = i < 5 ? Math.round(20 + rand() * 300) : Math.round(rand() * 14 * 24 * 60);
    plans.push({ createdMs: nowMs - ageMinutes * MIN, idx: i });
  }
  plans.sort((a, b) => a.createdMs - b.createdMs);

  plans.forEach(({ createdMs }, n) => {
    const [title, category, description] = SAMPLE_ISSUES[n % SAMPLE_ISSUES.length];
    const priority = /Payroll|Server room/.test(title) ? 'critical' : pickPriority(rand());
    const requester = staff[Math.floor(rand() * staff.length)];
    const tech = techs[Math.floor(rand() * techs.length)];
    const target = sla.policyFor(priority);
    const due = (ms) => ms <= nowMs;

    const ticket = tickets.createTicket(
      { title, description, category, priority },
      requester,
      iso(createdMs)
    );
    const id = ticket.id;

    // ~10% of the newest tickets stay unassigned so the queue is not empty.
    const ageMs = nowMs - createdMs;
    if (ageMs < 6 * 60 * MIN && rand() < 0.5) return;

    // Response at 20%–150% of target (some breach), assignment before that.
    const responseMs = createdMs + Math.round(target.response * (0.2 + rand() * 1.3)) * MIN;
    const assignMs = createdMs + Math.round((responseMs - createdMs) * 0.4);
    if (!due(assignMs)) return;
    const selfAssign = rand() < 0.35;
    tickets.assignTicket(id, tech.id, selfAssign ? tech : head, iso(assignMs));

    if (!due(responseMs)) return;
    tickets.changeStatus(id, 'in_progress', 'Looking into this now.', tech, iso(responseMs));

    // Resolution at 30%–140% of target.
    const resolveMs = createdMs + Math.round(target.resolution * (0.3 + rand() * 1.1)) * MIN;
    if (resolveMs > responseMs + 30 * MIN && rand() < 0.2) {
      const holdMs = responseMs + Math.round((resolveMs - responseMs) * 0.3);
      if (due(holdMs)) {
        tickets.addComment(id, 'Can you confirm when you are at your desk?', tech, iso(holdMs - 5 * MIN));
        tickets.changeStatus(id, 'on_hold', 'Waiting for user availability.', tech, iso(holdMs));
        const backMs = holdMs + Math.round((resolveMs - holdMs) * 0.5);
        if (!due(backMs)) return;
        tickets.changeStatus(id, 'in_progress', 'User available, continuing.', tech, iso(backMs));
      } else return;
    }
    if (!due(resolveMs) || resolveMs <= responseMs) return;
    tickets.changeStatus(id, 'resolved', 'Issue fixed and tested with the user.', tech, iso(resolveMs));

    const closeMs = resolveMs + Math.round((1 + rand() * 20) * 60) * MIN;
    if (due(closeMs) && rand() < 0.75) {
      tickets.changeStatus(id, 'closed', 'Confirmed working, thank you!', requester, iso(closeMs));
    }
  });

  // A few deliberately late tickets so the overdue report has something to show.
  const ago = (hours) => iso(nowMs - hours * 60 * MIN);
  const late1 = tickets.createTicket(
    {
      title: 'Main file server unreachable',
      category: 'Network / Internet',
      priority: 'critical',
      description: 'Nobody on the 3rd floor can open the shared drives (\\\\fileserver). Error: network path not found.',
    },
    staff[0],
    ago(6)
  );
  tickets.assignTicket(late1.id, techs[0].id, head, ago(5.5));

  const late2 = tickets.createTicket(
    {
      title: 'Accounting PC infected with adware',
      category: 'Software',
      priority: 'high',
      description: 'Pop-up ads keep appearing on PC ACC-07 and the browser home page changed by itself.',
    },
    staff[1],
    ago(30)
  );
  tickets.assignTicket(late2.id, techs[1].id, head, ago(29));
  tickets.changeStatus(late2.id, 'in_progress', 'Running a full malware scan.', techs[1], ago(27));

  tickets.createTicket(
    {
      title: 'Projector in Conference Room B not detected',
      category: 'Hardware',
      priority: 'medium',
      description: 'Laptops show "No signal" when connected by HDMI to the conference room projector.',
    },
    staff[2],
    ago(11)
  );

  // Unassigned tickets for testing assignment (and the e-mail sent to the technician).
  // Recent and mostly low/medium priority, so they are not overdue straight away.
  UNASSIGNED_ISSUES.forEach(([title, category, priority, description], n) => {
    const requester = staff[(n * 3 + 4) % staff.length];
    tickets.createTicket({ title, description, category, priority }, requester, ago(0.25 + n * 0.4));
  });
}

const UNASSIGNED_ISSUES = [
  ['Shared folder access for new project', 'Account / Access', 'high', 'Our team needs access to \\\\fileserver\\Projects\\2027-Launch by tomorrow.'],
  ['Mouse double-clicks by itself', 'Hardware', 'low', 'My mouse opens files twice when I click once. Tried another USB port.'],
  ['Cannot print in color', 'Printer', 'low', 'The 3rd floor printer only prints in black and white even when I choose color.'],
  ['Request: second monitor', 'Hardware', 'medium', 'I need a second monitor for reconciling reports side by side. Manager approved.'],
  ['Zoom keeps freezing', 'Software', 'medium', 'Zoom freezes for a few seconds every time someone shares their screen.'],
  ['Forgot email password', 'Account / Access', 'medium', 'I changed my password last week and now I cannot remember it.'],
  ['Wi-Fi drops in Conference Room A', 'Network / Internet', 'medium', 'Laptops lose Wi-Fi in Conference Room A during meetings.'],
  ['Spam emails getting through', 'Email', 'low', 'I received many suspicious emails today asking me to "verify my account".'],
  ['Install Google Chrome', 'Software', 'low', 'Please install Google Chrome; one of our vendor portals does not work in Edge.'],
  ['Laptop battery drains fast', 'Hardware', 'low', 'My laptop battery goes from 100% to 20% in about an hour.'],
];

async function ensureAdmin() {
  const head = db.get("SELECT id FROM users WHERE role = 'head' LIMIT 1");
  if (head) return null;
  const user = await users.createUser({
    name: config.adminName,
    email: config.adminEmail,
    password: config.adminPassword,
    role: 'head',
    department: 'IT',
  });
  console.log(`[seed] Created IT head account ${user.email}. Change the password after logging in.`);
  return user;
}

/** Seeds only when the users table is empty. Returns what was done. */
async function seedIfEmpty({ demo = config.seedDemo, now = new Date() } = {}) {
  const { count } = db.get('SELECT COUNT(*) AS count FROM users');
  if (count > 0) return 'skipped';
  if (!demo) {
    await ensureAdmin();
    return 'admin';
  }
  const people = await createDemoUsers();
  createDemoTickets(people, now);
  console.log('[seed] Demo data created. Log in with head@helpdesk.local / Head@12345');
  return 'demo';
}

module.exports = { seedIfEmpty, ensureAdmin, DEMO_USERS, DEMO_PASSWORDS };

import { api, initPage, esc, fmtDate, STATUS_LABEL, toast } from '../app.js';

const form = document.getElementById('filters');
const prev = document.getElementById('prevPage');
const next = document.getElementById('nextPage');
let page = 1;
let latest = 0;

const ROLE = { staff: 'Office staff', technician: 'IT technician', head: 'IT head' };
const GREY = 'bg-slate-100 text-slate-700';
const BLUE = 'bg-indigo-100 text-indigo-700';
const GREEN = 'bg-emerald-100 text-emerald-700';
const AMBER = 'bg-amber-100 text-amber-800';
const RED = 'bg-rose-100 text-rose-700';

const ACTION = {
  created: ['Ticket submitted', BLUE],
  assigned: ['Ticket assigned', BLUE],
  status_change: ['Status changed', BLUE],
  reopened: ['Ticket reopened', AMBER],
  comment: ['Comment added', GREY],
  priority_change: ['Priority changed', AMBER],
  sla_breach: ['SLA missed', RED],
  login: ['Logged in', GREEN],
  logout: ['Logged out', GREY],
  login_failed: ['Login failed', RED],
  user_created: ['User added', GREEN],
  user_updated: ['User updated', AMBER],
  report_exported: ['Report exported', GREY],
};

function actorCell(e) {
  if (e.actor_name) {
    return `<p class="font-medium">${esc(e.actor_name)}</p><p class="text-xs text-slate-500">${ROLE[e.actor_role]}</p>`;
  }
  return `<span class="text-slate-500">${e.action === 'login_failed' ? 'Not logged in' : 'System'}</span>`;
}

function detailCell(e) {
  const lines = [];
  if (e.ticket_id) {
    lines.push(
      `<a href="/ticket?id=${e.ticket_id}" class="font-medium text-indigo-700 hover:underline">${e.ticket_code}</a> · ${esc(e.ticket_title)}`
    );
  }
  if (e.target_name) lines.push(`<span class="font-medium">${esc(e.target_name)}</span> · ${esc(e.target_email)}`);
  const moved =
    ['status_change', 'reopened'].includes(e.action) &&
    `${STATUS_LABEL[e.from_status]} → ${STATUS_LABEL[e.to_status]}`;
  const text = [moved, e.detail].filter(Boolean).join(' · ');
  if (text) lines.push(`<span class="text-slate-500">${esc(text)}</span>`);
  return lines.map((l) => `<p class="break-words">${l}</p>`).join('') || '—';
}

/** Local midnight at the start of a yyyy-mm-dd day (plus `addDays`), as an ISO time. */
function dayStart(value, addDays = 0) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d + addDays).toISOString();
}

async function load() {
  const params = new URLSearchParams({ page });
  if (form.type.value) params.set('type', form.type.value);
  if (form.user.value) params.set('user', form.user.value);
  if (form.from.value) params.set('from', dayStart(form.from.value));
  if (form.to.value) params.set('to', dayStart(form.to.value, 1)); // include the whole "To" day

  latest += 1;
  const request = latest;
  try {
    const data = await api(`/audit?${params}`);
    if (request !== latest) return; // a newer filter change is already loading
    page = data.page;
    document.getElementById('rows').innerHTML =
      data.entries
        .map((e) => {
          const [label, color] = ACTION[e.action] || [e.action, GREY];
          return `<tr>
          <td class="whitespace-nowrap px-5 py-3 text-slate-600">${fmtDate(e.created_at)}</td>
          <td class="whitespace-nowrap px-3 py-3">${actorCell(e)}</td>
          <td class="px-3 py-3"><span class="badge ${color}">${esc(label)}</span></td>
          <td class="max-w-xl px-5 py-3">${detailCell(e)}</td>
        </tr>`;
        })
        .join('') ||
      '<tr><td colspan="4" class="px-5 py-10 text-center text-slate-500">No activity matches these filters.</td></tr>';
    document.getElementById('count').textContent =
      `${data.total} entr${data.total === 1 ? 'y' : 'ies'} · page ${data.page} of ${data.pages}`;
    prev.disabled = data.page <= 1;
    next.disabled = data.page >= data.pages;
  } catch (err) {
    toast(err.message, 'error');
  }
}

function goTo(newPage) {
  page = newPage;
  load();
  window.scrollTo({ top: 0 });
}

form.addEventListener('submit', (e) => e.preventDefault());
form.addEventListener('change', () => goTo(1));
prev.addEventListener('click', () => goTo(page - 1));
next.addEventListener('click', () => goTo(page + 1));

(async () => {
  await initPage('audit', ['head']);
  load();
  try {
    const { users } = await api('/users');
    users.sort((a, b) => a.name.localeCompare(b.name));
    form.user.insertAdjacentHTML(
      'beforeend',
      users.map((u) => `<option value="${u.id}">${esc(u.name)} (${ROLE[u.role]})</option>`).join('')
    );
  } catch (err) {
    toast(err.message, 'error');
  }
})();

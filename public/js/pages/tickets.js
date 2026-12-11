import { api, initPage, isIT, esc, timeAgo, fmtDate, priorityBadge, statusBadge, slaBadge, toast } from '../app.js';

const form = document.getElementById('filters');
const rowsEl = document.getElementById('rows');
const countEl = document.getElementById('count');
let user;
let debounce;

function readFilters() {
  const params = new URLSearchParams();
  ['q', 'status', 'priority', 'assignee'].forEach((k) => {
    const v = form[k].value.trim();
    if (v) params.set(k, v);
  });
  if (form.overdue.checked) params.set('overdue', 'true');
  return params;
}

function applyUrlFilters() {
  const url = new URLSearchParams(location.search);
  ['q', 'status', 'priority', 'assignee'].forEach((k) => {
    if (url.has(k)) form[k].value = url.get(k);
  });
  if (url.get('overdue') === 'true') form.overdue.checked = true;
}

async function load() {
  const params = readFilters();
  history.replaceState(null, '', `${location.pathname}?${params}`);
  try {
    const { tickets } = await api(`/tickets?${params}`);
    const it = isIT(user);
    rowsEl.innerHTML =
      tickets
        .map(
          (t) => `<tr class="cursor-pointer hover:bg-slate-50" data-id="${t.id}">
          <td class="max-w-xs px-5 py-3">
            <p class="truncate font-medium text-slate-900">${esc(t.title)}</p>
            <p class="text-xs text-slate-500">${t.code} · ${esc(t.category)}</p>
          </td>
          ${it ? `<td class="px-3 py-3"><p>${esc(t.requester_name)}</p><p class="text-xs text-slate-500">${esc(t.requester_department || '')}</p></td>` : ''}
          <td class="px-3 py-3">${priorityBadge(t.priority)}</td>
          <td class="px-3 py-3">${statusBadge(t.status)}</td>
          <td class="px-3 py-3">${t.assignee_name ? esc(t.assignee_name) : '<span class="text-slate-400">Unassigned</span>'}</td>
          <td class="whitespace-nowrap px-3 py-3" title="${fmtDate(t.created_at)}">${timeAgo(t.created_at)}</td>
          <td class="px-5 py-3">${slaBadge(t)}</td>
        </tr>`
        )
        .join('') ||
      `<tr><td colspan="7" class="px-5 py-10 text-center text-slate-500">No tickets match these filters.${
        it ? '' : ' <a class="font-medium text-indigo-600 hover:underline" href="/new-ticket">Report a problem →</a>'
      }</td></tr>`;
    countEl.textContent = `${tickets.length} ticket${tickets.length === 1 ? '' : 's'}`;
  } catch (err) {
    toast(err.message, 'error');
  }
}

rowsEl.addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-id]');
  if (row) location.href = `/ticket?id=${row.dataset.id}`;
});

form.addEventListener('submit', (e) => e.preventDefault());
form.addEventListener('change', load);
form.q.addEventListener('input', () => {
  clearTimeout(debounce);
  debounce = setTimeout(load, 300);
});

(async () => {
  user = await initPage('tickets');
  if (isIT(user)) {
    document.getElementById('pageTitle').textContent = 'All Tickets';
    document.getElementById('assigneeWrap').classList.remove('hidden');
    document.getElementById('overdueWrap').classList.replace('hidden', 'flex');
        document.querySelectorAll('.it-only').forEach((el) => el.classList.remove('hidden'));
    // IT technicians and the IT head do not submit tickets: no "+ New ticket" button.
    document.getElementById('newTicketBtn').remove();
    // The IT head assigns tickets to others, so only technicians get the "Me" filter.
    if (user.role === 'head') form.assignee.querySelector('option[value="me"]').remove();
  } else {
    document.getElementById('pageTitle').textContent = 'My Tickets';
    document.getElementById('newTicketBtn').classList.remove('hidden');
    form.status.value = '';
  }
  applyUrlFilters();
  load();
})();

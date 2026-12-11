import { api, initPage, esc, fmtDate, fmtDuration, priorityBadge, statusBadge, toast } from '../app.js';

let overdue = [];
let filter = 'all';
const pct = (v) => (v === null ? '—' : `${v}%`);
const rateClass = (v) => (v === null ? '' : v >= 90 ? 'text-emerald-600' : v >= 70 ? 'text-amber-600' : 'text-rose-600');

function renderOverdue() {
  const list = filter === 'all' ? overdue : overdue.filter((t) => t.breaches.includes(filter));
  document.getElementById('overdueRows').innerHTML =
    list
      .map((t) => {
        const due = t.breaches.includes('response') ? t.response_due_at : t.resolution_due_at;
        return `<tr class="hover:bg-slate-50">
          <td class="max-w-xs px-5 py-3"><a href="/ticket?id=${t.id}" class="block truncate font-medium text-indigo-700 hover:underline">${esc(t.title)}</a>
            <p class="text-xs text-slate-500">${t.code} · ${esc(t.requester_name)}</p></td>
          <td class="px-3 py-3">${priorityBadge(t.priority)}</td>
          <td class="px-3 py-3">${statusBadge(t.status)}</td>
          <td class="px-3 py-3">${t.assignee_name ? esc(t.assignee_name) : '<span class="font-medium text-amber-700">Unassigned</span>'}</td>
          <td class="px-3 py-3">${t.breaches.map((b) => `<span class="badge bg-rose-50 text-rose-700 ring-1 ring-rose-200">${b}</span>`).join(' ')}</td>
          <td class="whitespace-nowrap px-3 py-3 text-slate-600">${fmtDate(due)}</td>
          <td class="whitespace-nowrap px-2 py-3 text-right text-slate-600">${t.ageText}</td>
          <td class="px-5 py-3 text-right font-semibold text-rose-600">${t.overdueText}</td>
        </tr>`;
      })
      .join('') ||
    '<tr><td colspan="8" class="px-5 py-10 text-center text-slate-500">🎉 No overdue tickets.</td></tr>';
}

function renderPriorities(summary) {
  document.getElementById('priorityRows').innerHTML = summary.byPriority
    .map(
      (p) => `<tr>
      <td class="px-5 py-3">${priorityBadge(p.priority)}</td>
      <td class="px-3 py-3 text-right">${p.total}</td>
      <td class="px-3 py-3 text-right">${p.active}</td>
      <td class="px-3 py-3 text-right text-slate-500">${fmtDuration(p.targetResponseMinutes)}</td>
      <td class="px-3 py-3 text-right font-medium">${fmtDuration(p.avgResponseMinutes)}</td>
      <td class="px-3 py-3 text-right font-semibold ${rateClass(p.responseRate)}">${pct(p.responseRate)}</td>
      <td class="px-3 py-3 text-right text-slate-500">${fmtDuration(p.targetResolutionMinutes)}</td>
      <td class="px-3 py-3 text-right font-medium">${fmtDuration(p.avgResolutionMinutes)}</td>
      <td class="px-5 py-3 text-right font-semibold ${rateClass(p.resolutionRate)}">${pct(p.resolutionRate)}</td>
    </tr>`
    )
    .join('');
}

document.getElementById('breachFilter').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-filter]');
  if (!btn) return;
  filter = btn.dataset.filter;
  document.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('ring-2', b === btn));
  document.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('ring-indigo-300', b === btn));
  renderOverdue();
});

(async () => {
  await initPage('reports', ['technician', 'head']);
  try {
    const [o, s] = await Promise.all([api('/reports/overdue'), api('/reports/summary')]);
    overdue = o.tickets;
    document.getElementById('generated').textContent =
      `${o.count} active ticket${o.count === 1 ? '' : 's'} past due · generated ${fmtDate(o.generatedAt)}`;
    renderOverdue();
    renderPriorities(s);
  } catch (err) {
    toast(err.message, 'error');
  }
})();

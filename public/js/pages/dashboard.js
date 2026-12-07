import { api, initPage, esc, fmtDuration, priorityBadge, toast } from '../app.js';

const { Chart } = window;
Chart.defaults.font.family = 'Inter, ui-sans-serif, system-ui, sans-serif';
Chart.defaults.color = '#64748b';
Chart.defaults.plugins.legend.labels.boxWidth = 12;

const COLORS = {
  indigo: '#4f46e5',
  emerald: '#10b981',
  slate: '#cbd5e1',
  status: ['#0ea5e9', '#6366f1', '#8b5cf6', '#f59e0b', '#10b981', '#94a3b8'],
  priority: { critical: '#e11d48', high: '#f97316', medium: '#f59e0b', low: '#64748b' },
};

const hours = (m) => (m === null ? null : Math.round((m / 60) * 10) / 10);
const pct = (v) => (v === null ? '—' : `${v}%`);

function kpi(label, value, sub, tone = '') {
  return `<div class="card card-pad ${tone}">
    <p class="stat-label">${label}</p>
    <p class="stat-value">${value}</p>
    <p class="mt-1 text-xs text-slate-500">${sub}</p>
  </div>`;
}

function renderKpis(s) {
  const t = s.totals;
  document.getElementById('kpis').innerHTML = [
    kpi('Active tickets', t.active, `${t.all} total`),
    kpi('Unassigned', t.unassigned, 'waiting for a technician', t.unassigned ? 'ring-2 ring-amber-200' : ''),
    kpi('Overdue now', `<span class="${t.overdueNow ? 'text-rose-600' : ''}">${t.overdueNow}</span>`, 'past SLA due date', t.overdueNow ? 'ring-2 ring-rose-200' : ''),
    kpi('Avg first response', fmtDuration(t.avgResponseMinutes), `${pct(t.responseRate)} on time`),
    kpi('Avg resolution', fmtDuration(t.avgResolutionMinutes), `${pct(t.resolutionRate)} on time`),
    kpi('Resolved today', t.resolvedToday, 'tickets closed out today'),
  ].join('');
}

function renderCharts(s) {
  const dayLabels = s.daily.days.map((d) =>
    new Date(`${d}T00:00:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })
  );
  new Chart(document.getElementById('dailyChart'), {
    type: 'line',
    data: {
      labels: dayLabels,
      datasets: [
        { label: 'Created', data: s.daily.created, borderColor: COLORS.indigo, backgroundColor: 'rgba(79,70,229,.08)', fill: true, cubicInterpolationMode: 'monotone' },
        { label: 'Resolved', data: s.daily.resolved, borderColor: COLORS.emerald, backgroundColor: 'transparent', cubicInterpolationMode: 'monotone' },
      ],
    },
    options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
  });

  const statusKeys = Object.keys(s.byStatus);
  new Chart(document.getElementById('statusChart'), {
    type: 'doughnut',
    data: {
      labels: ['Open', 'Assigned', 'In Progress', 'On Hold', 'Resolved', 'Closed'],
      datasets: [{ data: statusKeys.map((k) => s.byStatus[k]), backgroundColor: COLORS.status, borderWidth: 2 }],
    },
    options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom' } } },
  });

  const labels = s.byPriority.map((p) => p.priority[0].toUpperCase() + p.priority.slice(1));
  const barColors = s.byPriority.map((p) => COLORS.priority[p.priority]);
  const barChart = (id, actualKey, targetKey) =>
    new Chart(document.getElementById(id), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Actual average', data: s.byPriority.map((p) => hours(p[actualKey])), backgroundColor: barColors, borderRadius: 6 },
          { label: 'SLA target', data: s.byPriority.map((p) => hours(p[targetKey])), backgroundColor: COLORS.slate, borderRadius: 6 },
        ],
      },
      options: {
        maintainAspectRatio: false,
        scales: { y: { beginAtZero: true, title: { display: true, text: 'hours' } } },
        plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw ?? '—'} h` } } },
      },
    });
  barChart('responseChart', 'avgResponseMinutes', 'targetResponseMinutes');
  barChart('resolutionChart', 'avgResolutionMinutes', 'targetResolutionMinutes');
}

function renderTechs(s) {
  const rows = s.technicians.map(
    (t) => `<tr>
      <td class="px-5 py-3"><p class="font-medium">${esc(t.name)}</p><p class="text-xs text-slate-500">${t.role === 'head' ? 'IT Head' : 'Technician'}</p></td>
      <td class="px-3 py-3 text-right">${t.activeAssigned}${t.overdueNow ? ` <span class="badge bg-rose-100 text-rose-700">${t.overdueNow} late</span>` : ''}</td>
      <td class="px-3 py-3 text-right">${t.resolved}</td>
      <td class="px-3 py-3 text-right">${fmtDuration(t.avgResponseMinutes)}</td>
      <td class="px-3 py-3 text-right">${fmtDuration(t.avgResolutionMinutes)}</td>
      <td class="px-5 py-3 text-right">${pct(t.resolutionRate)}</td>
    </tr>`
  );
  document.getElementById('techRows').innerHTML =
    rows.join('') || '<tr><td colspan="6" class="px-5 py-6 text-center text-slate-500">No technicians yet.</td></tr>';
}

function renderOverdue(list) {
  const el = document.getElementById('overdueList');
  if (!list.length) {
    el.innerHTML = '<li class="px-5 py-8 text-center text-sm text-slate-500">🎉 Nothing is overdue.</li>';
    return;
  }
  el.innerHTML = list
    .slice(0, 6)
    .map(
      (t) => `<li><a href="/ticket?id=${t.id}" class="flex items-start gap-3 px-5 py-3 hover:bg-slate-50">
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-medium">${esc(t.title)}</p>
          <p class="text-xs text-slate-500">${t.code} · ${esc(t.assignee_name || 'Unassigned')} · ${t.breaches.join(' + ')}</p>
        </div>
        <div class="text-right">${priorityBadge(t.priority)}<p class="mt-1 text-xs font-semibold text-rose-600">+${t.overdueText}</p></div>
      </a></li>`
    )
    .join('');
}

async function load() {
  await initPage('dashboard', ['technician', 'head']);
  try {
    const [summary, overdue] = await Promise.all([api('/reports/summary'), api('/reports/overdue')]);
    document.getElementById('slaMode').textContent =
      summary.slaMode === 'business' ? 'SLA: business hours' : 'SLA: 24/7 clock';
    renderKpis(summary);
    renderCharts(summary);
    renderTechs(summary);
    renderOverdue(overdue.tickets);
  } catch (err) {
    toast(err.message, 'error');
  }
}

load();

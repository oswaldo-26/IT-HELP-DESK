// Shared front-end helpers: API calls, session, layout, formatting.

const cache = { me: null, meta: null };

/** fetch() wrapper that sends/receives JSON and turns errors into exceptions. */
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (res.status === 401 && !location.pathname.match(/^\/(index(\.html)?)?$/)) {
    location.href = `/?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error('Not logged in');
  }
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

export async function getMe() {
  if (!cache.me) cache.me = (await api('/auth/me')).user;
  return cache.me;
}

export async function getMeta() {
  if (!cache.meta) cache.meta = await api('/meta');
  return cache.meta;
}

export const isIT = (user) => user && (user.role === 'technician' || user.role === 'head');
export const homeFor = (user) => (isIT(user) ? '/dashboard' : '/tickets');

/** Loads the user, redirects if their role is not allowed, renders the sidebar. */
export async function initPage(active, allowedRoles) {
  const user = await getMe();
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    location.href = homeFor(user);
    throw new Error('Not allowed');
  }
  renderShell(user, active);
  return user;
}

/* ------------------------------ Layout ------------------------------ */

const ICONS = {
  dashboard: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  tickets: 'M4 6h16M4 12h16M4 18h10',
  new: 'M12 5v14M5 12h14',
  reports: 'M9 17v-6M13 17V7M17 17v-3M5 21h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2z',
  users: 'M17 20h5v-2a4 4 0 00-5-3.87M9 20H2v-2a4 4 0 015-3.87m6-4a4 4 0 11-8 0 4 4 0 018 0zm6 2a3 3 0 11-6 0 3 3 0 016 0z',
  logout: 'M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1',
};

const icon = (name, cls = 'h-5 w-5') =>
  `<svg class="${cls}" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${ICONS[name]}"/></svg>`;

const ROLE_LABEL = { staff: 'Office Staff', technician: 'IT Technician', head: 'IT Head' };

function renderShell(user, active) {
  const links = [
    isIT(user) && { href: '/dashboard', key: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { href: '/tickets', key: 'tickets', label: isIT(user) ? 'All Tickets' : 'My Tickets', icon: 'tickets' },
    { href: '/new-ticket', key: 'new', label: 'Report a Problem', icon: 'new' },
    isIT(user) && { href: '/reports', key: 'reports', label: 'Overdue & Reports', icon: 'reports' },
    user.role === 'head' && { href: '/users', key: 'users', label: 'Users', icon: 'users' },
  ].filter(Boolean);

  const sidebar = document.getElementById('sidebar');
  sidebar.innerHTML = `
    <div class="flex h-16 items-center gap-2 border-b border-slate-800 px-5">
      <div class="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">HD</div>
      <div>
        <p class="text-sm font-semibold text-white">IT Help Desk</p>
        <p class="text-xs text-slate-400">Ticketing & SLA</p>
      </div>
    </div>
    <nav class="flex-1 space-y-1 p-3">
      ${links
        .map(
          (l) =>
            `<a href="${l.href}" class="nav-link ${l.key === active ? 'nav-link-active' : ''}">${icon(l.icon)}<span>${l.label}</span></a>`
        )
        .join('')}
    </nav>
    <div class="border-t border-slate-800 p-4">
      <p class="truncate text-sm font-medium text-white">${esc(user.name)}</p>
      <p class="truncate text-xs text-slate-400">${ROLE_LABEL[user.role]}${user.department ? ` · ${esc(user.department)}` : ''}</p>
      <button id="logoutBtn" class="mt-3 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 hover:text-white">${icon('logout', 'h-4 w-4')} Log out</button>
    </div>`;

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    location.href = '/';
  });

  const toggle = document.getElementById('menuToggle');
  if (toggle) {
    toggle.addEventListener('click', () => sidebar.classList.toggle('-translate-x-full'));
  }
}

/* ---------------------------- Formatting ---------------------------- */

export function esc(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

const dateFmt = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (iso) => (iso ? dateFmt.format(new Date(iso)) : '—');

export function timeAgo(iso) {
  if (!iso) return '—';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
}

export function fmtDuration(minutes) {
  if (minutes === null || minutes === undefined) return '—';
  let m = Math.abs(Math.round(minutes));
  if (m === 0) return '0m';
  const d = Math.floor(m / 1440);
  m -= d * 1440;
  const h = Math.floor(m / 60);
  m -= h * 60;
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).slice(0, 2).join(' ');
}

const PRIORITY_CLASS = {
  critical: 'bg-rose-100 text-rose-700 ring-1 ring-rose-200',
  high: 'bg-orange-100 text-orange-700 ring-1 ring-orange-200',
  medium: 'bg-amber-100 text-amber-800 ring-1 ring-amber-200',
  low: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
};
const STATUS_CLASS = {
  open: 'bg-sky-100 text-sky-700',
  assigned: 'bg-indigo-100 text-indigo-700',
  in_progress: 'bg-violet-100 text-violet-700',
  on_hold: 'bg-amber-100 text-amber-800',
  resolved: 'bg-emerald-100 text-emerald-700',
  closed: 'bg-slate-200 text-slate-600',
};
export const STATUS_LABEL = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
export const priorityBadge = (p) => `<span class="badge ${PRIORITY_CLASS[p] || ''}">${cap(p)}</span>`;
export const statusBadge = (s) => `<span class="badge ${STATUS_CLASS[s] || ''}">${STATUS_LABEL[s] || s}</span>`;

/** Compact SLA indicator for lists. */
export function slaBadge(t) {
  const s = t.sla;
  if (s.isOverdueNow) {
    const mins = Math.max(s.responseOverdueMinutes, s.resolutionOverdueMinutes);
    return `<span class="badge bg-rose-600 text-white">Overdue ${fmtDuration(mins)}</span>`;
  }
  if (t.status === 'resolved' || t.status === 'closed') {
    return s.resolutionBreached || s.responseBreached
      ? '<span class="badge bg-rose-50 text-rose-700 ring-1 ring-rose-200">SLA missed</span>'
      : '<span class="badge bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">Within SLA</span>';
  }
  const left = s.responseRemainingMinutes ?? s.resolutionRemainingMinutes;
  const which = s.responseRemainingMinutes !== null ? 'respond' : 'resolve';
  if (left === null) return '';
  const urgent = left <= 60;
  return `<span class="badge ${urgent ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}">${fmtDuration(left)} to ${which}</span>`;
}

/* ------------------------------ Toasts ------------------------------ */

export function toast(message, type = 'success') {
  let host = document.getElementById('toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.className = 'fixed bottom-4 right-4 z-50 space-y-2';
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = `rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg ${
    type === 'error' ? 'bg-rose-600' : 'bg-slate-900'
  }`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

export function showError(el, message) {
  el.textContent = message;
  el.classList.remove('hidden');
}

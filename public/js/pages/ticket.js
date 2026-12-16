import {
  api, initPage, isIT, esc, fmtDate, fmtDuration, timeAgo, cap,
  priorityBadge, statusBadge, slaBadge, toast, STATUS_LABEL,
} from '../app.js';

const id = new URLSearchParams(location.search).get('id');
let user;
let ticket;
let assignable = [];

const TRANSITIONS = {
  open: ['in_progress', 'on_hold', 'resolved', 'closed'],
  assigned: ['in_progress', 'on_hold', 'resolved', 'closed'],
  in_progress: ['on_hold', 'resolved'],
  on_hold: ['in_progress', 'resolved'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};

const ACTION_STYLE = {
  created: ['bg-sky-500', 'submitted the ticket'],
  assigned: ['bg-indigo-500', 'updated the assignment'],
  status_change: ['bg-violet-500', 'changed the status'],
  reopened: ['bg-amber-500', 'reopened the ticket'],
  comment: ['bg-slate-400', 'commented'],
  priority_change: ['bg-orange-500', 'changed the priority'],
  technician_contacted: ['bg-indigo-500', 'contacted the assigned technician by email'],
  sla_breach: ['bg-rose-600', 'SLA alert'],
};

/* ------------------------------ Render ------------------------------ */

function render() {
  document.title = `${ticket.code} · IT Help Desk`;
  document.getElementById('code').textContent = ticket.code;
  document.getElementById('title').textContent = ticket.title;
  document.getElementById('description').textContent = ticket.description;
  document.getElementById('badges').innerHTML =
    `${statusBadge(ticket.status)} ${priorityBadge(ticket.priority)} <span class="badge bg-slate-100 text-slate-600">${esc(ticket.category)}</span> ${slaBadge(ticket)}`;
  document.getElementById('metaLine').textContent =
    `Reported by ${ticket.requester_name} · ${fmtDate(ticket.created_at)} (${timeAgo(ticket.created_at)})`;

  renderTimeline();
  renderSla();
  renderDetails();
  renderActions();
  document.getElementById('commentForm').classList.toggle('hidden', ticket.status === 'closed');
}

function renderTimeline() {
  document.getElementById('timeline').innerHTML = ticket.history
    .map((h) => {
      const [dot, verb] = ACTION_STYLE[h.action] || ['bg-slate-400', h.action];
      const who = h.actor_name ? esc(h.actor_name) : 'System';
      const move =
        h.action === 'status_change' || h.action === 'reopened'
          ? ` <span class="text-slate-500">${STATUS_LABEL[h.from_status]} → <b class="font-medium text-slate-700">${STATUS_LABEL[h.to_status]}</b></span>`
          : '';
      const note = h.note
        ? `<p class="mt-1 whitespace-pre-wrap rounded-lg ${h.action === 'comment' ? 'bg-slate-50 p-3' : ''} ${h.action === 'sla_breach' ? 'text-rose-700' : ''} text-sm text-slate-700">${esc(h.note)}</p>`
        : '';
      return `<li class="relative flex gap-3">
        <span class="mt-1.5 h-2.5 w-2.5 flex-none rounded-full ${dot}"></span>
        <div class="min-w-0 flex-1">
          <p class="text-sm"><span class="font-medium">${who}</span> ${verb}${move}</p>
          <p class="text-xs text-slate-400">${fmtDate(h.created_at)}</p>
          ${note}
        </div>
      </li>`;
    })
    .join('');
}

function slaRow(label, due, actualAt, minutes, breached, remaining, overdue) {
  let state;
  if (actualAt) {
    state = breached
      ? `<span class="font-semibold text-rose-600">${fmtDuration(minutes)} · missed by ${fmtDuration(overdue)}</span>`
      : `<span class="font-semibold text-emerald-600">${fmtDuration(minutes)} · on time</span>`;
  } else if (breached) {
    state = `<span class="font-semibold text-rose-600">Overdue by ${fmtDuration(overdue)}</span>`;
  } else if (remaining !== null) {
    state = `<span class="font-semibold ${remaining <= 60 ? 'text-amber-600' : 'text-slate-700'}">${fmtDuration(remaining)} remaining</span>`;
  } else {
    state = '<span class="text-slate-400">Not applicable</span>';
  }
  return `<div>
    <dt class="text-xs font-medium uppercase tracking-wide text-slate-500">${label}</dt>
    <dd class="mt-1">${state}</dd>
    <dd class="text-xs text-slate-500">Due ${fmtDate(due)}${actualAt ? ` · done ${fmtDate(actualAt)}` : ''}</dd>
  </div>`;
}

function renderSla() {
  const s = ticket.sla;
  document.getElementById('slaBox').innerHTML =
    slaRow('First response', ticket.response_due_at, ticket.first_response_at, s.responseMinutes,
      s.responseBreached, s.responseRemainingMinutes, s.responseOverdueMinutes) +
    slaRow('Resolution', ticket.resolution_due_at, ticket.resolved_at, s.resolutionMinutes,
      s.resolutionBreached, s.resolutionRemainingMinutes, s.resolutionOverdueMinutes) +
    `<div><dt class="text-xs font-medium uppercase tracking-wide text-slate-500">Ticket age</dt>
      <dd class="mt-1 font-semibold text-slate-700">${fmtDuration(ticket.age_minutes)}</dd></div>`;
}

function renderDetails() {
  const row = (k, v) => `<div class="flex justify-between gap-4"><dt class="text-slate-500">${k}</dt><dd class="text-right font-medium">${v}</dd></div>`;
  document.getElementById('details').innerHTML = [
    row('Requester', `${esc(ticket.requester_name)}<br><span class="text-xs font-normal text-slate-500">${esc(ticket.requester_department || ticket.requester_email)}</span>`),
    row('Assignee', ticket.assignee_name ? esc(ticket.assignee_name) : '<span class="text-slate-400">Unassigned</span>'),
    row('Created', fmtDate(ticket.created_at)),
    row('Assigned', fmtDate(ticket.assigned_at)),
    row('Resolved', fmtDate(ticket.resolved_at)),
    row('Closed', fmtDate(ticket.closed_at)),
  ].join('');
}

/** Which status moves can this user make? Mirrors the server rules. */
function allowedMoves() {
  const moves = TRANSITIONS[ticket.status] || [];
  if (user.role === 'head' || (user.role === 'technician' && ticket.assignee_id === user.id)) {
    return moves.filter((m) => ticket.assignee_id || ['closed'].includes(m) || ticket.status === 'resolved');
  }
  if (ticket.requester_id === user.id) {
    if (['open', 'assigned'].includes(ticket.status)) return ['closed'];
    if (ticket.status === 'resolved') return ['closed', 'in_progress'];
  }
  return [];
}

const MOVE_LABEL = (to) => {
  if (ticket.status === 'resolved' && to === 'in_progress') return 'Reopen ticket';
  if (to === 'closed' && ['open', 'assigned'].includes(ticket.status)) return 'Cancel ticket';
  if (to === 'closed') return ticket.requester_id === user.id ? 'Confirm & close' : 'Close ticket';
  return `Mark ${STATUS_LABEL[to]}`;
};
const MOVE_CLASS = (to) =>
  to === 'resolved' ? 'btn-success' : to === 'closed' && ticket.status !== 'resolved' ? 'btn-danger' : 'btn-secondary';

function renderActions() {
  const parts = [];
  const active = !['resolved', 'closed'].includes(ticket.status);

  if (user.role === 'head' && ticket.assignee_role === 'technician' && ticket.assignee_email) {
    parts.push(`<form id="contactTechnicianForm" class="space-y-2">
      <label class="label" for="technicianMessage">Message to ${esc(ticket.assignee_name)}</label>
      <textarea id="technicianMessage" class="input min-h-[80px]" maxlength="2000" required placeholder="Write a message to the assigned technician…"></textarea>
      <p class="break-words text-xs text-slate-500">Subject: Re: [${esc(ticket.code)}] ${esc(ticket.title)}</p>
      <button class="btn-secondary w-full" type="submit">Send email</button>
    </form>`);
  }

  if (active && user.role === 'head') {
    parts.push(`<form id="assignForm" class="space-y-2">
      <label class="label" for="assigneeId">${ticket.assignee_id ? 'Reassign to' : 'Assign to'}</label>
      <div class="flex gap-2">
        <select id="assigneeId" class="input">${assignable
          .map((u) => `<option value="${u.id}" ${u.id === ticket.assignee_id ? 'selected' : ''}>${esc(u.name)}${u.role === 'head' ? ' (IT Head)' : ''}</option>`)
          .join('')}</select>
        <button class="btn-primary" type="submit">Save</button>
      </div></form>`);
    parts.push(`<form id="priorityForm" class="space-y-2">
      <label class="label" for="newPriority">Priority</label>
      <div class="flex gap-2">
        <select id="newPriority" class="input">${['critical', 'high', 'medium', 'low']
          .map((p) => `<option value="${p}" ${p === ticket.priority ? 'selected' : ''}>${cap(p)}</option>`)
          .join('')}</select>
        <button class="btn-secondary" type="submit">Update</button>
      </div>
      <p class="text-xs text-slate-500">Due dates are recalculated from the creation time.</p></form>`);
  }
  if (active && user.role === 'technician' && !ticket.assignee_id) {
    parts.push('<button id="takeBtn" class="btn-primary w-full">Take this ticket</button>');
  }

  const moves = allowedMoves();
  if (moves.length) {
    parts.push(`<div class="space-y-2">
      <label class="label" for="statusNote">Update status</label>
      <textarea id="statusNote" class="input min-h-[70px]" maxlength="2000" placeholder="Note (required when resolving or reopening)"></textarea>
      <div class="flex flex-wrap gap-2">${moves
        .map((m) => `<button class="${MOVE_CLASS(m)} btn-sm" data-move="${m}">${MOVE_LABEL(m)}</button>`)
        .join('')}</div></div>`);
  } else if (isIT(user) && active && !ticket.assignee_id) {
    parts.push('<p class="text-sm text-slate-500">Assign this ticket before changing its status.</p>');
  }

  const card = document.getElementById('actionsCard');
  card.classList.toggle('hidden', parts.length === 0);
  document.getElementById('actions').innerHTML = parts.join('');
  wireActions();
}

/* ------------------------------ Actions ------------------------------ */

async function run(promise, message) {
  try {
    ({ ticket } = await promise);
    render();
    toast(message);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function wireActions() {
  const contactForm = document.getElementById('contactTechnicianForm');
  if (contactForm) {
    contactForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = document.getElementById('technicianMessage').value.trim();
      if (!message) return;
      const button = contactForm.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const result = await api(`/tickets/${id}/contact-technician`, {
          method: 'POST',
          body: { message },
        });
        contactForm.reset();
        toast(`Email sent via ${result.via}`);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  const assignForm = document.getElementById('assignForm');
  if (assignForm) {
    assignForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const assigneeId = Number(document.getElementById('assigneeId').value);
      run(api(`/tickets/${id}/assign`, { method: 'PATCH', body: { assigneeId } }), 'Assignment saved');
    });
  }
  const priorityForm = document.getElementById('priorityForm');
  if (priorityForm) {
    priorityForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const priority = document.getElementById('newPriority').value;
      run(api(`/tickets/${id}/priority`, { method: 'PATCH', body: { priority } }), 'Priority updated');
    });
  }
  const takeBtn = document.getElementById('takeBtn');
  if (takeBtn) {
    takeBtn.addEventListener('click', () =>
      run(api(`/tickets/${id}/assign`, { method: 'PATCH', body: { assigneeId: user.id } }), 'Ticket assigned to you')
    );
  }
  document.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const note = document.getElementById('statusNote').value.trim();
      run(
        api(`/tickets/${id}/status`, { method: 'PATCH', body: { status: btn.dataset.move, note } }),
        `Status changed to ${STATUS_LABEL[btn.dataset.move]}`
      );
    });
  });
}

document.getElementById('commentForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const noteEl = document.getElementById('note');
  const note = noteEl.value.trim();
  if (!note) return;
  run(api(`/tickets/${id}/comments`, { method: 'POST', body: { note } }), 'Comment posted').then(() => {
    noteEl.value = '';
  });
});

(async () => {
  user = await initPage('tickets');
  if (!id) {
    location.href = '/tickets';
    return;
  }
  if (new URLSearchParams(location.search).get('created')) {
    document.getElementById('createdBanner').classList.remove('hidden');
  }
  try {
    const requests = [api(`/tickets/${id}`)];
    if (user.role === 'head') requests.push(api('/users/assignable'));
    const [t, a] = await Promise.all(requests);
    ticket = t.ticket;
    assignable = a ? a.users : [];
    render();
  } catch (err) {
    document.querySelector('main').innerHTML = `<div class="page-message text-center text-slate-500">${esc(err.message)} <a href="/tickets" class="text-indigo-600 hover:underline">Back to tickets</a></div>`;
  }
})();

import { api, initPage, getMeta, fmtDuration, priorityBadge, showError, esc } from '../app.js';

const form = document.getElementById('ticketForm');
const errorBox = document.getElementById('formError');
const button = document.getElementById('submitBtn');

(async () => {
  await initPage('new', ['staff']);
  const meta = await getMeta();
  form.category.innerHTML = meta.categories.map((c) => `<option>${esc(c)}</option>`).join('');

  document.getElementById('slaTable').innerHTML = meta.priorities
    .slice()
    .reverse()
    .map((p) => {
      const t = meta.slaTargets[p];
      return `<tr><td class="py-2">${priorityBadge(p)}</td><td class="py-2">${fmtDuration(t.response)}</td><td class="py-2">${fmtDuration(t.resolution)}</td></tr>`;
    })
    .join('');
  const b = meta.businessHours;
  document.getElementById('slaNote').textContent =
    meta.slaMode === 'business'
      ? `Counted in business hours only (${b.startHour}:00–${b.endHour}:00, working days).`
      : 'Counted around the clock from the moment you submit.';
})();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.classList.add('hidden');
  button.disabled = true;
  try {
    const { ticket } = await api('/tickets', {
      method: 'POST',
      body: {
        title: form.title.value,
        category: form.category.value,
        priority: form.priority.value,
        description: form.description.value,
      },
    });
    location.href = `/ticket?id=${ticket.id}&created=1`;
  } catch (err) {
    showError(errorBox, err.message);
    button.disabled = false;
  }
});

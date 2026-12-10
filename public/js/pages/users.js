import { api, initPage, esc, toast, showError } from '../app.js';

const ROLE = { staff: 'Office staff', technician: 'IT technician', head: 'IT head' };
const ROLE_CLASS = {
  staff: 'bg-slate-100 text-slate-700',
  technician: 'bg-indigo-100 text-indigo-700',
  head: 'bg-violet-100 text-violet-700',
};

const form = document.getElementById('userForm');
const dialog = document.getElementById('userDialog');
const errorBox = document.getElementById('formError');
const filterRole = document.getElementById('filterRole');
const filterDepartment = document.getElementById('filterDepartment');
const NO_DEPARTMENT = '(none)';
let me;
let users = [];

/** Departments are typed by hand, so "IT", "it" and "IT " count as the same one. */
const departmentKey = (u) => (u.department || '').trim().toLowerCase() || NO_DEPARTMENT;

/** List the departments that exist right now, keeping the current choice if it is still there. */
function fillDepartments() {
  const names = new Map();
  users.forEach((u) => {
    const key = departmentKey(u);
    if (!names.has(key)) names.set(key, key === NO_DEPARTMENT ? 'No department' : u.department.trim());
  });
  const current = filterDepartment.value;
  filterDepartment.innerHTML =
    '<option value="">All departments</option>' +
    [...names]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`)
      .join('');
  filterDepartment.value = names.has(current) ? current : '';
}

function render() {
  const shown = users.filter(
    (u) =>
      (!filterRole.value || u.role === filterRole.value) &&
      (!filterDepartment.value || departmentKey(u) === filterDepartment.value)
  );
  document.getElementById('userCount').textContent = `Showing ${shown.length} of ${users.length} users`;
  document.getElementById('userRows').innerHTML = shown
    .map(
      (u) => `<tr class="${u.active ? '' : 'opacity-60'}">
      <td class="px-5 py-3"><p class="font-medium">${esc(u.name)}</p><p class="text-xs text-slate-500">${esc(u.email)}</p></td>
      <td class="px-3 py-3"><span class="badge ${ROLE_CLASS[u.role]}">${ROLE[u.role]}</span></td>
      <td class="px-3 py-3">${esc(u.department || '—')}</td>
      <td class="px-3 py-3">${u.active ? '<span class="badge bg-emerald-100 text-emerald-700">Active</span>' : '<span class="badge bg-slate-200 text-slate-600">Disabled</span>'}</td>
      <td class="whitespace-nowrap px-5 py-3 text-right">
        <button class="btn-secondary btn-sm" data-edit="${u.id}">Edit</button>
        ${u.id === me.id ? '' : `<button class="btn-secondary btn-sm" data-toggle="${u.id}">${u.active ? 'Disable' : 'Enable'}</button>`}
      </td>
    </tr>`
    )
    .join('') || '<tr><td colspan="5" class="px-5 py-10 text-center text-slate-500">No users match these filters.</td></tr>';
}

async function load() {
  ({ users } = await api('/users'));
  fillDepartments();
  render();
}

function resetForm() {
  form.reset();
  document.getElementById('userId').value = '';
  document.getElementById('formTitle').textContent = 'Add a user';
  document.getElementById('saveBtn').textContent = 'Add user';
  document.getElementById('pwHint').textContent = 'At least 8 characters.';
  form.email.disabled = false;
  errorBox.classList.add('hidden');
}

function startEdit(user) {
  document.getElementById('userId').value = user.id;
  form.name.value = user.name;
  form.email.value = user.email;
  form.email.disabled = true;
  form.role.value = user.role;
  form.department.value = user.department || '';
  form.password.value = '';
  document.getElementById('formTitle').textContent = `Edit ${user.name}`;
  document.getElementById('saveBtn').textContent = 'Save changes';
  document.getElementById('pwHint').textContent = 'Leave blank to keep the current password.';
  dialog.showModal();
  form.name.focus();
}

/** Ask before disabling an account. Resolves to true only if "Disable account" is clicked. */
function confirmDisable(user) {
  const box = document.getElementById('disableDialog');
  document.getElementById('disableName').textContent = `${user.name} (${user.email})`;
  box.returnValue = ''; // pressing Esc keeps the last value, so clear it first
  box.showModal();
  return new Promise((resolve) => {
    box.addEventListener('close', () => resolve(box.returnValue === 'disable'), { once: true });
  });
}

document.getElementById('userRows').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const toggle = e.target.closest('[data-toggle]');
  if (edit) startEdit(users.find((u) => u.id === Number(edit.dataset.edit)));
  if (toggle) {
    const user = users.find((u) => u.id === Number(toggle.dataset.toggle));
    if (user.active && !(await confirmDisable(user))) return;
    try {
      await api(`/users/${user.id}`, { method: 'PATCH', body: { active: !user.active } });
      toast(`${user.name} ${user.active ? 'disabled' : 'enabled'}`);
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }
});

document.getElementById('userFilters').addEventListener('change', render);

document.getElementById('openUserDialog').addEventListener('click', () => {
  resetForm();
  dialog.showModal();
  form.name.focus();
});

document.getElementById('closeDialog').addEventListener('click', () => dialog.close());
document.getElementById('cancelForm').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', resetForm);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.classList.add('hidden');
  const id = document.getElementById('userId').value;
  const body = {
    name: form.name.value,
    role: form.role.value,
    department: form.department.value,
  };
  if (form.password.value) body.password = form.password.value;
  try {
    if (id) {
      await api(`/users/${id}`, { method: 'PATCH', body });
      toast('User updated');
    } else {
      await api('/users', { method: 'POST', body: { ...body, email: form.email.value, password: form.password.value } });
      toast('User added');
    }
    dialog.close();
    load();
  } catch (err) {
    showError(errorBox, err.message);
  }
});

(async () => {
  me = await initPage('users', ['head']);
  load();
})();

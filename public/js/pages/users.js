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
let me;
let users = [];

function render() {
  document.getElementById('userRows').innerHTML = users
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
    .join('');
}

async function load() {
  ({ users } = await api('/users'));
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

document.getElementById('userRows').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const toggle = e.target.closest('[data-toggle]');
  if (edit) startEdit(users.find((u) => u.id === Number(edit.dataset.edit)));
  if (toggle) {
    const user = users.find((u) => u.id === Number(toggle.dataset.toggle));
    try {
      await api(`/users/${user.id}`, { method: 'PATCH', body: { active: !user.active } });
      toast(`${user.name} ${user.active ? 'disabled' : 'enabled'}`);
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }
});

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

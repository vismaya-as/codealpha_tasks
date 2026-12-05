import { apiFetch, escapeHtml, getInitials, openModal, showToast } from '/js/api.js';

let searchDebounceTimer = null;

export function renderTeamModal(state, callbacks) {
  const alertBox = document.getElementById('teamAlert');
  alertBox.classList.add('hidden');

  const canManage = ['owner', 'admin'].includes(state.project.my_role);
  const isOwner = state.project.my_role === 'owner';

  document.getElementById('inviteSection').classList.toggle('hidden', !canManage);
  document.getElementById('teamMemberCount').textContent = String(state.members.length);

  const list = document.getElementById('teamMembersList');
  list.innerHTML = state.members
    .map((m) => {
      const canRemove =
        m.role !== 'owner' &&
        (isOwner || (state.project.my_role === 'admin' && m.role === 'member'));

      const roleControl =
        isOwner && m.role !== 'owner'
          ? `
            <select class="filter-select member-role-select" data-user-id="${m.id}" aria-label="Role for ${escapeHtml(m.name)}">
              <option value="member" ${m.role === 'member' ? 'selected' : ''}>Member</option>
              <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option>
            </select>
          `
          : `<span class="badge badge-role">${escapeHtml(m.role)}</span>`;

      const removeBtn = canRemove
        ? `<button type="button" class="btn btn-danger btn-sm remove-member-btn" data-user-id="${m.id}">Remove</button>`
        : '';

      return `
        <div class="member-row">
          <div class="member-info">
            <span class="avatar" style="background-color: ${escapeHtml(m.avatar_color || '#4f46e5')};">
              ${escapeHtml(getInitials(m.name))}
            </span>
            <div class="member-meta">
              <div class="member-name">${escapeHtml(m.name)} ${m.id === state.currentUser.id ? '(You)' : ''}</div>
              <div class="member-email">${escapeHtml(m.email)}</div>
            </div>
          </div>
          <div class="member-actions">
            ${roleControl}
            ${removeBtn}
          </div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.member-role-select').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const userId = sel.getAttribute('data-user-id');
      try {
        await apiFetch(`/api/projects/${state.project.id}/members/${userId}`, {
          method: 'PATCH',
          body: JSON.stringify({ role: sel.value }),
        });
        const member = state.members.find((m) => String(m.id) === String(userId));
        if (member) member.role = sel.value;
        showToast({ title: 'Role updated', message: `Member role changed to ${sel.value}.`, type: 'success' });
      } catch (err) {
        showToast({ title: 'Update failed', message: err.message, type: 'error' });
        renderTeamModal(state, callbacks);
      }
    });
  });

  list.querySelectorAll('.remove-member-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const userId = btn.getAttribute('data-user-id');
      if (!window.confirm('Remove this member from the project?')) return;

      try {
        await apiFetch(`/api/projects/${state.project.id}/members/${userId}`, {
          method: 'DELETE',
        });
        state.members = state.members.filter((m) => String(m.id) !== String(userId));
        callbacks.onMembersChanged();
        renderTeamModal(state, callbacks);
        showToast({ title: 'Member removed', message: 'Access revoked for this project.', type: 'info' });
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.remove('hidden');
      }
    });
  });
}

export function initTeamModal(state, callbacks) {
  const openBtn = document.getElementById('openTeamModalBtn');
  const searchInput = document.getElementById('userSearchInput');
  const resultsBox = document.getElementById('userSearchResults');
  const roleSelect = document.getElementById('inviteRoleSelect');
  const alertBox = document.getElementById('teamAlert');

  openBtn?.addEventListener('click', () => {
    searchInput.value = '';
    resultsBox.innerHTML = '';
    resultsBox.classList.add('hidden');
    renderTeamModal(state, callbacks);
    openModal('teamModal');
  });

  searchInput?.addEventListener('input', () => {
    clearTimeout(searchDebounceTimer);
    const q = searchInput.value.trim();

    if (!q) {
      resultsBox.innerHTML = '';
      resultsBox.classList.add('hidden');
      return;
    }

    searchDebounceTimer = setTimeout(async () => {
      try {
        const data = await apiFetch(
          `/api/users/search?q=${encodeURIComponent(q)}&projectId=${state.project.id}`
        );
        const users = data.users || [];

        if (users.length === 0) {
          resultsBox.innerHTML = `<div style="padding: 12px; font-size: 0.825rem; color: var(--text-muted);">No matching registered users found.</div>`;
          resultsBox.classList.remove('hidden');
          return;
        }

        resultsBox.innerHTML = users
          .map(
            (u) => `
            <div class="search-result-row">
              <div class="member-info">
                <span class="avatar avatar-sm" style="background-color: ${escapeHtml(u.avatar_color || '#4f46e5')};">
                  ${escapeHtml(getInitials(u.name))}
                </span>
                <div class="member-meta">
                  <div class="member-name">${escapeHtml(u.name)}</div>
                  <div class="member-email">${escapeHtml(u.email)}</div>
                </div>
              </div>
              ${
                u.is_member
                  ? `<span class="badge badge-status-completed">Joined</span>`
                  : `<button type="button" class="btn btn-primary btn-sm invite-user-btn" data-user-id="${u.id}">Invite</button>`
              }
            </div>
          `
          )
          .join('');

        resultsBox.classList.remove('hidden');

        resultsBox.querySelectorAll('.invite-user-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const userId = Number(btn.getAttribute('data-user-id'));
            alertBox.classList.add('hidden');
            try {
              btn.disabled = true;
              btn.textContent = 'Adding...';
              const res = await apiFetch(`/api/projects/${state.project.id}/members`, {
                method: 'POST',
                body: JSON.stringify({ userId, role: roleSelect.value }),
              });

              if (!state.members.some((m) => m.id === res.member.id)) {
                state.members.push(res.member);
              }
              callbacks.onMembersChanged();
              renderTeamModal(state, callbacks);
              searchInput.value = '';
              resultsBox.classList.add('hidden');
              showToast({
                title: 'Member invited',
                message: `${res.member.name} joined the project.`,
                type: 'success',
              });
            } catch (err) {
              alertBox.textContent = err.message;
              alertBox.classList.remove('hidden');
              btn.disabled = false;
              btn.textContent = 'Invite';
            }
          });
        });
      } catch (err) {
        console.error('[TeamModal] User search failed:', err.message);
      }
    }, 240);
  });
}

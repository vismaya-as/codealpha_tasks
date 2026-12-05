import {
  apiFetch,
  closeModal,
  escapeHtml,
  formatRelativeTime,
  getInitials,
  openModal,
  showToast,
} from '/js/api.js';

let activeTaskId = null;
let renderedCommentIds = new Set();

function renderCommentsList(comments) {
  const container = document.getElementById('detailCommentsList');
  const countEl = document.getElementById('detailCommentCount');
  if (!container) return;

  renderedCommentIds = new Set(comments.map((c) => c.id));
  if (countEl) countEl.textContent = String(comments.length);

  if (comments.length === 0) {
    container.innerHTML = `<div style="font-size: 0.825rem; color: var(--text-muted); padding: 8px 0;">No comments yet. Start the conversation below.</div>`;
    return;
  }

  container.innerHTML = comments
    .map(
      (c) => `
      <div class="comment-item" data-comment-id="${c.id}">
        <span class="avatar avatar-sm" style="background-color: ${escapeHtml(c.author_color || '#4f46e5')};">
          ${escapeHtml(getInitials(c.author_name || 'U'))}
        </span>
        <div class="comment-bubble">
          <div class="comment-header">
            <span class="comment-author">${escapeHtml(c.author_name)}</span>
            <span class="comment-time">${formatRelativeTime(c.created_at)}</span>
          </div>
          <div class="comment-text">${escapeHtml(c.content)}</div>
        </div>
      </div>
    `
    )
    .join('');

  container.scrollTop = container.scrollHeight;
}

export function appendLiveCommentToModal(comment) {
  if (!activeTaskId || Number(comment.task_id) !== Number(activeTaskId)) return;
  if (renderedCommentIds.has(comment.id)) return;

  const container = document.getElementById('detailCommentsList');
  const countEl = document.getElementById('detailCommentCount');
  if (!container) return;

  if (renderedCommentIds.size === 0) {
    container.innerHTML = '';
  }

  renderedCommentIds.add(comment.id);
  if (countEl) countEl.textContent = String(renderedCommentIds.size);

  const el = document.createElement('div');
  el.className = 'comment-item';
  el.setAttribute('data-comment-id', String(comment.id));
  el.innerHTML = `
    <span class="avatar avatar-sm" style="background-color: ${escapeHtml(comment.author_color || '#4f46e5')};">
      ${escapeHtml(getInitials(comment.author_name || 'U'))}
    </span>
    <div class="comment-bubble">
      <div class="comment-header">
        <span class="comment-author">${escapeHtml(comment.author_name)}</span>
        <span class="comment-time">${formatRelativeTime(comment.created_at)}</span>
      </div>
      <div class="comment-text">${escapeHtml(comment.content)}</div>
    </div>
  `;
  container.appendChild(el);
  container.scrollTop = container.scrollHeight;
}

export function getActiveModalTaskId() {
  const modal = document.getElementById('taskDetailModal');
  return modal?.classList.contains('open') ? activeTaskId : null;
}

export function populateMemberSelectOptions(selectEl, members, includeUnassigned = true) {
  if (!selectEl) return;
  const current = selectEl.value;
  const options = includeUnassigned ? ['<option value="">Unassigned</option>'] : ['<option value="">All Assignees</option>'];

  for (const m of members) {
    options.push(`<option value="${m.id}">${escapeHtml(m.name)}</option>`);
  }
  selectEl.innerHTML = options.join('');
  if (current) selectEl.value = current;
}

export async function openTaskDetailModal(taskId, state) {
  const alertBox = document.getElementById('taskDetailAlert');
  alertBox.classList.add('hidden');

  try {
    const data = await apiFetch(`/api/tasks/${taskId}`);
    const { task, comments } = data;
    activeTaskId = task.id;

    document.getElementById('taskDetailIdTag').textContent = `#${task.id}`;
    document.getElementById('detailTaskTitle').value = task.title;
    document.getElementById('detailTaskDesc').value = task.description || '';
    document.getElementById('detailTaskStatus').value = task.status;
    document.getElementById('detailTaskPriority').value = task.priority;
    document.getElementById('detailTaskDueDate').value = task.due_date ? String(task.due_date).slice(0, 10) : '';
    document.getElementById('detailTaskCreator').textContent = task.creator_name || 'Unknown';

    const assigneeSelect = document.getElementById('detailTaskAssignee');
    populateMemberSelectOptions(assigneeSelect, state.members, true);
    assigneeSelect.value = task.assigned_to ? String(task.assigned_to) : '';

    const canDelete =
      task.created_by === state.currentUser.id ||
      task.assigned_to === state.currentUser.id ||
      ['owner', 'admin'].includes(state.project.my_role);
    document.getElementById('deleteTaskBtn').classList.toggle('hidden', !canDelete);

    renderCommentsList(comments || []);
    document.getElementById('commentInput').value = '';

    openModal('taskDetailModal');
  } catch (err) {
    showToast({ title: 'Could not open task', message: err.message, type: 'error' });
  }
}

export function initTaskModal(state, callbacks) {
  const saveBtn = document.getElementById('saveTaskChangesBtn');
  const deleteBtn = document.getElementById('deleteTaskBtn');
  const commentForm = document.getElementById('commentForm');

  saveBtn?.addEventListener('click', async () => {
    if (!activeTaskId) return;
    const alertBox = document.getElementById('taskDetailAlert');
    alertBox.classList.add('hidden');

    const title = document.getElementById('detailTaskTitle').value.trim();
    const description = document.getElementById('detailTaskDesc').value.trim();
    const status = document.getElementById('detailTaskStatus').value;
    const priority = document.getElementById('detailTaskPriority').value;
    const assignedToVal = document.getElementById('detailTaskAssignee').value;
    const dueDate = document.getElementById('detailTaskDueDate').value;

    if (!title) {
      alertBox.textContent = 'Task title cannot be empty.';
      alertBox.classList.remove('hidden');
      return;
    }

    try {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';

      const res = await apiFetch(`/api/tasks/${activeTaskId}`, {
        method: 'PUT',
        body: JSON.stringify({
          title,
          description,
          status,
          priority,
          assigned_to: assignedToVal ? Number(assignedToVal) : null,
          due_date: dueDate || null,
        }),
      });

      callbacks.onTaskUpdated(res.task);
      showToast({ title: 'Task saved', message: 'Changes synced with team.', type: 'success' });
      closeModal('taskDetailModal');
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.classList.remove('hidden');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
    }
  });

  deleteBtn?.addEventListener('click', async () => {
    if (!activeTaskId) return;
    if (!window.confirm('Delete this task permanently? This cannot be undone.')) return;

    try {
      deleteBtn.disabled = true;
      await apiFetch(`/api/tasks/${activeTaskId}`, { method: 'DELETE' });
      callbacks.onTaskDeleted(activeTaskId);
      closeModal('taskDetailModal');
      showToast({ title: 'Task deleted', message: 'Removed from board.', type: 'info' });
    } catch (err) {
      showToast({ title: 'Delete failed', message: err.message, type: 'error' });
    } finally {
      deleteBtn.disabled = false;
    }
  });

  commentForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeTaskId) return;

    const input = document.getElementById('commentInput');
    const postBtn = document.getElementById('postCommentBtn');
    const content = input.value.trim();
    if (!content) return;

    try {
      postBtn.disabled = true;
      postBtn.textContent = 'Posting...';

      const res = await apiFetch(`/api/tasks/${activeTaskId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });

      input.value = '';
      appendLiveCommentToModal(res.comment);
      callbacks.onCommentAdded(activeTaskId);
    } catch (err) {
      showToast({ title: 'Comment error', message: err.message, type: 'error' });
    } finally {
      postBtn.disabled = false;
      postBtn.textContent = 'Post Comment';
    }
  });
}

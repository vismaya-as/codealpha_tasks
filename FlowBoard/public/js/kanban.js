import {
  apiFetch,
  closeModal,
  escapeHtml,
  formatDateInfo,
  getInitials,
  initAppShell,
  openModal,
  showToast,
} from '/js/api.js';
import { initNotifications } from '/js/notifications.js';
import { getSocket, joinProjectRoom } from '/js/socketClient.js';
import {
  appendLiveCommentToModal,
  getActiveModalTaskId,
  initTaskModal,
  openTaskDetailModal,
  populateMemberSelectOptions,
} from '/js/taskModal.js';
import { initTeamModal, renderTeamModal } from '/js/teamModal.js';

const state = {
  currentUser: null,
  project: null,
  members: [],
  tasks: [],
};

const COLUMNS = ['todo', 'in_progress', 'completed'];
let draggedTaskId = null;

function renderProjectHeader() {
  const { project, members } = state;
  if (!project) return;

  document.title = `${project.title} — FlowBoard`;
  document.getElementById('projectBreadcrumbTitle').textContent = project.title;
  document.getElementById('projectTitleHeading').textContent = project.title;
  document.getElementById('projectRoleBadge').textContent = project.my_role;
  document.getElementById('projectDescText').textContent =
    project.description || 'Collaborate on tasks, priorities, and delivery milestones.';

  const deadlineTag = document.getElementById('projectDeadlineTag');
  const dateInfo = formatDateInfo(project.deadline, false);
  deadlineTag.className = 'deadline-pill';
  if (project.deadline) {
    deadlineTag.textContent = dateInfo.isOverdue ? `Overdue (${dateInfo.text})` : `Due ${dateInfo.text}`;
    if (dateInfo.isOverdue) deadlineTag.classList.add('overdue');
    else if (dateInfo.isSoon) deadlineTag.classList.add('soon');
  } else {
    deadlineTag.textContent = 'No deadline';
  }

  const canEditProject = ['owner', 'admin'].includes(project.my_role);
  document.getElementById('openEditProjectBtn').classList.toggle('hidden', !canEditProject);

  // Render header avatar stack
  const stackEl = document.getElementById('projectMembersAvatars');
  const maxVisible = 5;
  const visible = members.slice(0, maxVisible);
  const overflow = members.length - maxVisible;
  stackEl.innerHTML =
    visible
      .map(
        (m) => `
      <span class="avatar avatar-sm" style="background-color: ${escapeHtml(m.avatar_color || '#4f46e5')};" title="${escapeHtml(m.name)} (${escapeHtml(m.role)})">
        ${escapeHtml(getInitials(m.name))}
      </span>
    `
      )
      .join('') +
    (overflow > 0 ? `<span class="avatar avatar-sm avatar-overflow">+${overflow}</span>` : '');

  syncMemberDropdowns();
}

function syncMemberDropdowns() {
  populateMemberSelectOptions(document.getElementById('filterAssignee'), state.members, false);
  populateMemberSelectOptions(document.getElementById('newTaskAssignee'), state.members, true);
}

function getFilteredTasks() {
  const search = (document.getElementById('taskSearchInput')?.value || '').trim().toLowerCase();
  const priority = document.getElementById('filterPriority')?.value || '';
  const assignee = document.getElementById('filterAssignee')?.value || '';

  return state.tasks.filter((task) => {
    if (priority && task.priority !== priority) return false;
    if (assignee && String(task.assigned_to || '') !== assignee) return false;
    if (search) {
      const inTitle = task.title.toLowerCase().includes(search);
      const inDesc = (task.description || '').toLowerCase().includes(search);
      if (!inTitle && !inDesc) return false;
    }
    return true;
  });
}

function createTaskCardElement(task) {
  const card = document.createElement('article');
  card.className = 'task-card';
  card.draggable = true;
  card.dataset.taskId = String(task.id);
  card.tabIndex = 0;

  const dateInfo = formatDateInfo(task.due_date, task.status === 'completed');
  const dueBadge = task.due_date
    ? `<span class="task-due ${dateInfo.isOverdue ? 'overdue' : ''}">
         <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
           <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
           <line x1="16" y1="2" x2="16" y2="6"></line>
           <line x1="8" y1="2" x2="8" y2="6"></line>
           <line x1="3" y1="10" x2="21" y2="10"></line>
         </svg>
         ${escapeHtml(dateInfo.isOverdue ? `Overdue · ${dateInfo.text}` : dateInfo.text)}
       </span>`
    : '';

  const assigneeAvatar = task.assigned_to
    ? `<span class="avatar avatar-sm" style="background-color: ${escapeHtml(task.assignee_color || '#4f46e5')};" title="Assigned to ${escapeHtml(task.assignee_name)}">
         ${escapeHtml(getInitials(task.assignee_name || 'U'))}
       </span>`
    : `<span class="avatar avatar-sm" style="background-color: #cbd5e1; color: #475569;" title="Unassigned">—</span>`;

  card.innerHTML = `
    <div class="task-card-top">
      <span class="badge badge-priority-${escapeHtml(task.priority)}">${escapeHtml(task.priority.toUpperCase())}</span>
      <span class="task-card-id">#${task.id}</span>
    </div>
    <h3 class="task-card-title">${escapeHtml(task.title)}</h3>
    <div class="task-card-footer">
      <div class="task-meta-group">
        ${dueBadge}
        <span class="task-comment-count" title="${task.comment_count || 0} comments">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
          ${task.comment_count || 0}
        </span>
      </div>
      ${assigneeAvatar}
    </div>
  `;

  card.addEventListener('dragstart', (e) => {
    draggedTaskId = task.id;
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(task.id));
  });

  card.addEventListener('dragend', () => {
    draggedTaskId = null;
    card.classList.remove('dragging');
    document.querySelectorAll('.kanban-column').forEach((col) => col.classList.remove('drag-over'));
  });

  card.addEventListener('click', () => {
    openTaskDetailModal(task.id, state);
  });

  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      openTaskDetailModal(task.id, state);
    }
  });

  return card;
}

function renderBoard() {
  const filtered = getFilteredTasks();

  for (const status of COLUMNS) {
    const colEl = document.getElementById(`column-${status}`);
    const countEl = document.getElementById(`count-${status}`);
    if (!colEl || !countEl) continue;

    const colTasks = filtered
      .filter((t) => t.status === status)
      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0) || a.id - b.id);

    countEl.textContent = String(colTasks.length);
    colEl.innerHTML = '';

    if (colTasks.length === 0) {
      colEl.innerHTML = `<div class="kanban-empty-col">Drop tasks here</div>`;
    } else {
      for (const task of colTasks) {
        colEl.appendChild(createTaskCardElement(task));
      }
    }
  }
}

function getDropOrderIndex(columnCardsContainer, clientY) {
  const cards = [...columnCardsContainer.querySelectorAll('.task-card:not(.dragging)')];
  let insertIndex = cards.length;

  for (let i = 0; i < cards.length; i += 1) {
    const rect = cards[i].getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    if (clientY < midY) {
      insertIndex = i;
      break;
    }
  }
  return insertIndex;
}

function setupDragAndDrop() {
  document.querySelectorAll('.kanban-column').forEach((column) => {
    const targetStatus = column.getAttribute('data-status');
    const cardsContainer = column.querySelector('.kanban-cards');

    column.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      column.classList.add('drag-over');
    });

    column.addEventListener('dragleave', (e) => {
      if (!column.contains(e.relatedTarget)) {
        column.classList.remove('drag-over');
      }
    });

    column.addEventListener('drop', async (e) => {
      e.preventDefault();
      column.classList.remove('drag-over');

      const rawId = draggedTaskId || Number(e.dataTransfer.getData('text/plain'));
      const taskId = Number(rawId);
      if (!taskId) return;

      const taskIndex = state.tasks.findIndex((t) => t.id === taskId);
      if (taskIndex === -1) return;

      const task = state.tasks[taskIndex];
      const previousState = { ...task };
      const orderIndex = getDropOrderIndex(cardsContainer, e.clientY);

      // Optimistic local state update
      task.status = targetStatus;
      task.order_index = orderIndex;
      const columnPeers = state.tasks
        .filter((t) => t.status === targetStatus && t.id !== taskId)
        .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
      columnPeers.splice(orderIndex, 0, task);
      columnPeers.forEach((t, idx) => {
        t.order_index = idx;
      });
      renderBoard();

      try {
        const res = await apiFetch(`/api/tasks/${taskId}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: targetStatus, order_index: orderIndex }),
        });
        const idx = state.tasks.findIndex((t) => t.id === taskId);
        if (idx !== -1) {
          state.tasks[idx] = res.task;
          renderBoard();
        }
        if (previousState.status !== targetStatus) {
          showToast({ title: 'Status updated', message: `"${task.title}" moved.`, type: 'success' });
        }
      } catch (err) {
        // Rollback on error
        state.tasks[taskIndex] = previousState;
        renderBoard();
        showToast({ title: 'Move failed', message: err.message, type: 'error' });
      }
    });
  });
}

function setupSocketSync(projectId) {
  joinProjectRoom(projectId);
  const socket = getSocket();
  if (!socket) return;

  socket.on('task_created', ({ task }) => {
    if (!task || Number(task.project_id) !== Number(projectId)) return;
    if (!state.tasks.some((t) => t.id === task.id)) {
      state.tasks.push(task);
      renderBoard();
    }
  });

  socket.on('task_updated', ({ task }) => {
    if (!task || Number(task.project_id) !== Number(projectId)) return;
    const idx = state.tasks.findIndex((t) => t.id === task.id);
    if (idx !== -1) state.tasks[idx] = task;
    else state.tasks.push(task);
    renderBoard();
  });

  socket.on('task_status_changed', ({ task }) => {
    if (!task || Number(task.project_id) !== Number(projectId)) return;
    const idx = state.tasks.findIndex((t) => t.id === task.id);
    if (idx !== -1) state.tasks[idx] = task;
    else state.tasks.push(task);
    renderBoard();
  });

  socket.on('task_deleted', ({ taskId }) => {
    state.tasks = state.tasks.filter((t) => Number(t.id) !== Number(taskId));
    renderBoard();
    if (Number(getActiveModalTaskId()) === Number(taskId)) {
      closeModal('taskDetailModal');
      showToast({ title: 'Task removed', message: 'This task was deleted by a teammate.', type: 'info' });
    }
  });

  socket.on('new_comment', ({ taskId, comment }) => {
    const task = state.tasks.find((t) => Number(t.id) === Number(taskId));
    if (task) {
      task.comment_count = (task.comment_count || 0) + 1;
      renderBoard();
    }
    appendLiveCommentToModal(comment);
  });

  socket.on('member_added', ({ member }) => {
    if (!member) return;
    if (!state.members.some((m) => m.id === member.id)) {
      state.members.push(member);
      renderProjectHeader();
      if (document.getElementById('teamModal')?.classList.contains('open')) {
        renderTeamModal(state, { onMembersChanged: renderProjectHeader });
      }
    }
  });

  socket.on('member_removed', ({ userId }) => {
    if (Number(userId) === state.currentUser.id) {
      window.location.href = '/dashboard.html';
      return;
    }
    state.members = state.members.filter((m) => Number(m.id) !== Number(userId));
    state.tasks.forEach((t) => {
      if (Number(t.assigned_to) === Number(userId)) {
        t.assigned_to = null;
        t.assignee_name = null;
      }
    });
    renderProjectHeader();
    renderBoard();
  });

  socket.on('project_updated', ({ project }) => {
    if (!project) return;
    state.project = { ...state.project, ...project };
    renderProjectHeader();
  });

  socket.on('project_deleted', () => {
    window.location.href = '/dashboard.html';
  });
}

function setupProjectModals(projectId) {
  const newTaskForm = document.getElementById('newTaskForm');
  const openNewTaskBtn = document.getElementById('openNewTaskBtn');

  const openTaskModalWithStatus = (status = 'todo') => {
    document.getElementById('newTaskAlert').classList.add('hidden');
    newTaskForm.reset();
    document.getElementById('newTaskStatus').value = status;
    populateMemberSelectOptions(document.getElementById('newTaskAssignee'), state.members, true);
    openModal('newTaskModal');
  };

  openNewTaskBtn?.addEventListener('click', () => openTaskModalWithStatus('todo'));

  document.querySelectorAll('[data-quick-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openTaskModalWithStatus(btn.getAttribute('data-quick-add'));
    });
  });

  newTaskForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('newTaskAlert');
    const submitBtn = document.getElementById('createTaskSubmitBtn');
    alertBox.classList.add('hidden');

    const title = document.getElementById('newTaskTitle').value.trim();
    const description = document.getElementById('newTaskDescription').value.trim();
    const status = document.getElementById('newTaskStatus').value;
    const priority = document.getElementById('newTaskPriority').value;
    const assignedToVal = document.getElementById('newTaskAssignee').value;
    const dueDate = document.getElementById('newTaskDueDate').value;

    if (!title) {
      alertBox.textContent = 'Task title is required.';
      alertBox.classList.remove('hidden');
      return;
    }

    try {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating...';

      const res = await apiFetch(`/api/projects/${projectId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          status,
          priority,
          assigned_to: assignedToVal ? Number(assignedToVal) : null,
          due_date: dueDate || null,
        }),
      });

      if (!state.tasks.some((t) => t.id === res.task.id)) {
        state.tasks.push(res.task);
      }
      renderBoard();
      closeModal('newTaskModal');
      showToast({ title: 'Task created', message: `"${res.task.title}" added to board.`, type: 'success' });
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Task';
    }
  });

  // Project Settings Modal
  const openEditProjectBtn = document.getElementById('openEditProjectBtn');
  const editProjectForm = document.getElementById('editProjectForm');
  const deleteProjectBtn = document.getElementById('deleteProjectBtn');

  openEditProjectBtn?.addEventListener('click', () => {
    document.getElementById('editProjectAlert').classList.add('hidden');
    document.getElementById('editProjectTitle').value = state.project.title;
    document.getElementById('editProjectDesc').value = state.project.description || '';
    document.getElementById('editProjectDeadline').value = state.project.deadline
      ? String(state.project.deadline).slice(0, 10)
      : '';
    deleteProjectBtn.classList.toggle('hidden', state.project.my_role !== 'owner');
    openModal('editProjectModal');
  });

  editProjectForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('editProjectAlert');
    const saveBtn = document.getElementById('saveProjectBtn');
    alertBox.classList.add('hidden');

    const title = document.getElementById('editProjectTitle').value.trim();
    const description = document.getElementById('editProjectDesc').value.trim();
    const deadline = document.getElementById('editProjectDeadline').value;

    try {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';

      const res = await apiFetch(`/api/projects/${projectId}`, {
        method: 'PUT',
        body: JSON.stringify({ title, description, deadline: deadline || null }),
      });

      state.project = { ...state.project, ...res.project };
      renderProjectHeader();
      closeModal('editProjectModal');
      showToast({ title: 'Project updated', message: 'Settings saved.', type: 'success' });
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.classList.remove('hidden');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
    }
  });

  deleteProjectBtn?.addEventListener('click', async () => {
    if (!window.confirm(`Delete "${state.project.title}" and all of its tasks permanently?`)) return;
    try {
      await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' });
      window.location.href = '/dashboard.html';
    } catch (err) {
      showToast({ title: 'Delete failed', message: err.message, type: 'error' });
    }
  });
}

async function bootstrapKanban() {
  const params = new URLSearchParams(window.location.search);
  const projectId = Number.parseInt(params.get('id'), 10);
  const initialTaskId = params.get('task') ? Number.parseInt(params.get('task'), 10) : null;

  if (!Number.isInteger(projectId) || projectId <= 0) {
    window.location.href = '/dashboard.html';
    return;
  }

  try {
    state.currentUser = await initAppShell(projectId);
    initNotifications();

    const [projectRes, tasksRes] = await Promise.all([
      apiFetch(`/api/projects/${projectId}`),
      apiFetch(`/api/projects/${projectId}/tasks`),
    ]);

    state.project = projectRes.project;
    state.members = projectRes.project.members || [];
    state.tasks = tasksRes.tasks || [];

    renderProjectHeader();
    renderBoard();
    setupDragAndDrop();
    setupProjectModals(projectId);
    setupSocketSync(projectId);

    initTaskModal(state, {
      onTaskUpdated: (updatedTask) => {
        const idx = state.tasks.findIndex((t) => t.id === updatedTask.id);
        if (idx !== -1) state.tasks[idx] = updatedTask;
        renderBoard();
      },
      onTaskDeleted: (deletedId) => {
        state.tasks = state.tasks.filter((t) => t.id !== deletedId);
        renderBoard();
      },
      onCommentAdded: (taskId) => {
        const task = state.tasks.find((t) => t.id === taskId);
        if (task) {
          task.comment_count = (task.comment_count || 0) + 1;
          renderBoard();
        }
      },
    });

    initTeamModal(state, {
      onMembersChanged: () => {
        renderProjectHeader();
      },
    });

    // Filters
    document.getElementById('taskSearchInput')?.addEventListener('input', renderBoard);
    document.getElementById('filterPriority')?.addEventListener('change', renderBoard);
    document.getElementById('filterAssignee')?.addEventListener('change', renderBoard);

    if (Number.isInteger(initialTaskId) && initialTaskId > 0) {
      openTaskDetailModal(initialTaskId, state);
    }
  } catch (err) {
    showToast({ title: 'Workspace error', message: err.message, type: 'error' });
    if (err.status === 403 || err.status === 404) {
      setTimeout(() => {
        window.location.href = '/dashboard.html';
      }, 1500);
    }
  }
}

bootstrapKanban();

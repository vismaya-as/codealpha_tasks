import {
  apiFetch,
  closeModal,
  escapeHtml,
  formatDateInfo,
  formatRelativeTime,
  getInitials,
  initAppShell,
  openModal,
  renderSidebarProjects,
  showToast,
} from '/js/api.js';
import { initNotifications } from '/js/notifications.js';

let allProjects = [];

function renderAvatarStack(members = []) {
  const maxVisible = 4;
  const visible = members.slice(0, maxVisible);
  const overflow = members.length - maxVisible;

  const chips = visible
    .map(
      (m) => `
      <span class="avatar avatar-sm" style="background-color: ${escapeHtml(m.avatar_color || '#4f46e5')};" title="${escapeHtml(m.name)} (${escapeHtml(m.role)})">
        ${escapeHtml(getInitials(m.name))}
      </span>
    `
    )
    .join('');

  const extra = overflow > 0 ? `<span class="avatar avatar-sm avatar-overflow">+${overflow}</span>` : '';
  return `<div class="avatar-stack">${chips}${extra}</div>`;
}

function renderProjectsGrid(filterText = '') {
  const grid = document.getElementById('projectsGrid');
  const countLabel = document.getElementById('projectsCountLabel');
  if (!grid) return;

  const q = filterText.trim().toLowerCase();
  const filtered = q
    ? allProjects.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          (p.description && p.description.toLowerCase().includes(q))
      )
    : allProjects;

  if (countLabel) {
    countLabel.textContent = `${filtered.length} project${filtered.length === 1 ? '' : 's'}`;
  }

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <div class="empty-state-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
          </svg>
        </div>
        <h3>${q ? 'No matching projects found' : 'No projects yet'}</h3>
        <p>${q ? 'Try clearing your search filter to see all active workspaces.' : 'Create your first project to start organizing tasks on a real-time Kanban board.'}</p>
        ${q ? '' : '<button type="button" class="btn btn-primary" id="emptyCreateProjectBtn">Create First Project</button>'}
      </div>
    `;
    const emptyBtn = document.getElementById('emptyCreateProjectBtn');
    emptyBtn?.addEventListener('click', () => openModal('newProjectModal'));
    return;
  }

  grid.innerHTML = filtered
    .map((project) => {
      const total = project.total_tasks || 0;
      const done = project.completed_count || 0;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      const dateInfo = formatDateInfo(project.deadline, total > 0 && done === total);
      const deadlineClass = dateInfo.isOverdue ? 'overdue' : dateInfo.isSoon ? 'soon' : '';
      const deadlineLabel = project.deadline
        ? dateInfo.isOverdue
          ? `Overdue (${dateInfo.text})`
          : `Due ${dateInfo.text}`
        : 'No deadline';

      return `
        <article class="project-card" data-project-id="${project.id}" tabindex="0" role="link" aria-label="Open ${escapeHtml(project.title)}">
          <div class="project-card-top">
            <div>
              <h3 class="project-card-title">${escapeHtml(project.title)}</h3>
              <p class="project-card-desc">${escapeHtml(project.description || 'No description provided.')}</p>
            </div>
            <span class="badge badge-role">${escapeHtml(project.my_role)}</span>
          </div>

          <div class="project-progress-wrap">
            <div class="project-progress-meta">
              <span>${done} of ${total} tasks completed</span>
              <strong>${pct}%</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width: ${pct}%;"></div>
            </div>
          </div>

          <div class="project-card-footer">
            ${renderAvatarStack(project.members)}
            <span class="deadline-pill ${deadlineClass}">${escapeHtml(deadlineLabel)}</span>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.project-card').forEach((card) => {
    const navigate = () => {
      const id = card.getAttribute('data-project-id');
      window.location.href = `/project.html?id=${id}`;
    };
    card.addEventListener('click', navigate);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        navigate();
      }
    });
  });
}

function renderRecentActivity(recentTasks = []) {
  const list = document.getElementById('recentActivityList');
  if (!list) return;

  if (recentTasks.length === 0) {
    list.innerHTML = `<div style="font-size: 0.85rem; color: var(--text-muted); padding: 12px 0;">No recent task updates yet.</div>`;
    return;
  }

  const statusText = {
    todo: 'To Do',
    in_progress: 'In Progress',
    completed: 'Completed',
  };

  list.innerHTML = recentTasks
    .map(
      (t) => `
      <a href="/project.html?id=${t.project_id}&task=${t.id}" class="activity-item">
        <span class="avatar avatar-sm" style="background-color: ${escapeHtml(t.assignee_color || '#64748b')};">
          ${escapeHtml(getInitials(t.assignee_name || 'UN'))}
        </span>
        <div style="min-width: 0; flex: 1;">
          <div class="activity-title">${escapeHtml(t.title)}</div>
          <div class="activity-meta">
            ${escapeHtml(t.project_title)} · <span class="badge badge-status-${t.status}" style="padding: 1px 7px; font-size: 0.68rem;">${statusText[t.status] || t.status}</span> · ${formatRelativeTime(t.updated_at)}
          </div>
        </div>
      </a>
    `
    )
    .join('');
}

async function loadDashboardData() {
  const [projectsRes, metricsRes] = await Promise.all([
    apiFetch('/api/projects'),
    apiFetch('/api/projects/metrics'),
  ]);

  allProjects = projectsRes.projects || [];
  renderSidebarProjects(allProjects);
  renderProjectsGrid(document.getElementById('projectSearchInput')?.value || '');

  const metrics = metricsRes.metrics || {};
  document.getElementById('metricTotalProjects').textContent = String(metrics.totalProjects ?? 0);
  document.getElementById('metricMyTasksDue').textContent = String(metrics.myTasksDue ?? 0);
  document.getElementById('metricInProgress').textContent = String(metrics.tasksInProgress ?? 0);
  document.getElementById('metricCompleted').textContent = String(metrics.completedTasks ?? 0);

  renderRecentActivity(metricsRes.recentTasks || []);
}

async function bootstrapDashboard() {
  try {
    const user = await initAppShell();
    initNotifications();

    const firstName = user.name.split(' ')[0];
    document.getElementById('welcomeHeading').textContent = `Welcome back, ${firstName}`;

    await loadDashboardData();

    const searchInput = document.getElementById('projectSearchInput');
    searchInput?.addEventListener('input', (e) => {
      renderProjectsGrid(e.target.value);
    });

    const openBtn = document.getElementById('openNewProjectBtn');
    openBtn?.addEventListener('click', () => {
      document.getElementById('newProjectAlert').classList.add('hidden');
      document.getElementById('newProjectForm').reset();
      openModal('newProjectModal');
    });

    const form = document.getElementById('newProjectForm');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const alertBox = document.getElementById('newProjectAlert');
      const submitBtn = document.getElementById('createProjectSubmitBtn');
      alertBox.classList.add('hidden');

      const title = document.getElementById('projectTitle').value.trim();
      const description = document.getElementById('projectDescription').value.trim();
      const deadline = document.getElementById('projectDeadline').value;

      if (title.length < 2) {
        alertBox.textContent = 'Project title must be at least 2 characters.';
        alertBox.classList.remove('hidden');
        return;
      }

      try {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Creating...';

        const data = await apiFetch('/api/projects', {
          method: 'POST',
          body: JSON.stringify({ title, description, deadline: deadline || null }),
        });

        closeModal('newProjectModal');
        showToast({ title: 'Project created', message: `"${data.project.title}" is ready.`, type: 'success' });
        await loadDashboardData();
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create Project';
      }
    });
  } catch (err) {
    console.error('[Dashboard] Init error:', err);
  }
}

bootstrapDashboard();

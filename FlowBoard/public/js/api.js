/**
 * Centralized Fetch API wrapper with JSON parsing, error normalization, and 401 handling.
 */
export async function apiFetch(url, options = {}) {
  const { silent = false, headers = {}, ...rest } = options;

  const config = {
    credentials: 'include',
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...rest,
  };

  const response = await fetch(url, config);
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    if (response.status === 401 && !silent) {
      const path = window.location.pathname;
      if (!path.endsWith('/login.html') && !path.endsWith('/register.html') && path !== '/' && !path.endsWith('/index.html')) {
        window.location.href = '/login.html';
      }
    }
    const message = data?.error || data?.message || `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

/**
 * Escapes HTML special characters to safely interpolate user content into templates.
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Computes 1-2 uppercase initials from a full name.
 */
export function getInitials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Formats a YYYY-MM-DD date string nicely and flags overdue status.
 */
export function formatDateInfo(dateStr, isCompleted = false) {
  if (!dateStr) return { text: 'No date', isOverdue: false, isSoon: false };
  const clean = String(dateStr).slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) return { text: clean, isOverdue: false, isSoon: false };

  const target = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));
  const formatted = target.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  if (isCompleted) {
    return { text: formatted, isOverdue: false, isSoon: false, diffDays };
  }

  return {
    text: diffDays === 0 ? 'Today' : diffDays === 1 ? 'Tomorrow' : formatted,
    isOverdue: diffDays < 0,
    isSoon: diffDays >= 0 && diffDays <= 2,
    diffDays,
  };
}

/**
 * Converts a timestamp into a human-friendly relative time string.
 */
export function formatRelativeTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Displays a floating toast notification in the bottom-right container.
 */
export function showToast({ title = '', message = '', type = 'info', duration = 3800 }) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <div class="toast-content">
      ${title ? `<div class="toast-title">${escapeHtml(title)}</div>` : ''}
      ${message ? `<div class="toast-message">${escapeHtml(message)}</div>` : ''}
    </div>
    <button type="button" class="toast-close" aria-label="Dismiss">&times;</button>
  `;

  const removeToast = () => {
    if (toast.parentNode) toast.remove();
  };

  toast.querySelector('.toast-close').addEventListener('click', removeToast);
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(removeToast, duration);
  }
}

/* Modal Management */
let lastTriggerElement = null;

export function openModal(modalId) {
  const overlay = document.getElementById(modalId);
  if (!overlay) return;
  lastTriggerElement = document.activeElement;
  overlay.classList.add('open');

  const firstInput = overlay.querySelector('input:not([type="hidden"]), textarea, select');
  if (firstInput) {
    requestAnimationFrame(() => firstInput.focus());
  }
}

export function closeModal(modalId) {
  const overlay = document.getElementById(modalId);
  if (!overlay) return;
  overlay.classList.remove('open');
  if (lastTriggerElement && typeof lastTriggerElement.focus === 'function') {
    lastTriggerElement.focus();
  }
}

export function setupModalHandlers() {
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });

  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    let pressedOnBackdrop = false;
    overlay.addEventListener('pointerdown', (e) => {
      pressedOnBackdrop = e.target === overlay;
    });
    overlay.addEventListener('pointerup', (e) => {
      if (pressedOnBackdrop && e.target === overlay) {
        closeModal(overlay.id);
      }
      pressedOnBackdrop = false;
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const openModals = [...document.querySelectorAll('.modal-overlay.open')];
      if (openModals.length > 0) {
        closeModal(openModals[openModals.length - 1].id);
      }
    }
  });
}

/**
 * Initializes shared sidebar collapse, mobile drawer, user capsule, and sidebar project list.
 */
export async function initAppShell(activeProjectId = null) {
  setupModalHandlers();

  const sidebar = document.getElementById('appSidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  const collapseBtn = document.getElementById('sidebarCollapseBtn');
  const mobileBtn = document.getElementById('mobileMenuBtn');

  if (localStorage.getItem('flowboard_sidebar_collapsed') === 'true') {
    sidebar?.classList.add('collapsed');
    document.body.classList.add('sidebar-collapsed');
  }

  collapseBtn?.addEventListener('click', () => {
    const collapsed = sidebar.classList.toggle('collapsed');
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    localStorage.setItem('flowboard_sidebar_collapsed', String(collapsed));
  });

  const closeMobileDrawer = () => {
    sidebar?.classList.remove('mobile-open');
    backdrop?.classList.remove('visible');
  };

  mobileBtn?.addEventListener('click', () => {
    sidebar?.classList.add('mobile-open');
    backdrop?.classList.add('visible');
  });

  backdrop?.addEventListener('click', closeMobileDrawer);

  // Logout button
  const logoutBtn = document.getElementById('logoutBtn');
  logoutBtn?.addEventListener('click', async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (_) {}
    window.location.href = '/login.html';
  });

  // Load current user and populate sidebar capsule
  const authData = await apiFetch('/api/auth/me');
  const user = authData.user;

  const avatarEl = document.getElementById('sidebarUserAvatar');
  const nameEl = document.getElementById('sidebarUserName');
  const emailEl = document.getElementById('sidebarUserEmail');
  if (avatarEl) {
    avatarEl.textContent = getInitials(user.name);
    avatarEl.style.backgroundColor = user.avatar_color || '#4f46e5';
  }
  if (nameEl) nameEl.textContent = user.name;
  if (emailEl) emailEl.textContent = user.email;

  // Populate sidebar quick project links
  try {
    const projData = await apiFetch('/api/projects');
    renderSidebarProjects(projData.projects || [], activeProjectId);
  } catch (_) {}

  return user;
}

export function renderSidebarProjects(projects, activeProjectId = null) {
  const list = document.getElementById('sidebarProjectsList');
  if (!list) return;

  if (!projects.length) {
    list.innerHTML = `<div style="padding: 8px 12px; font-size: 0.78rem; color: #64748b;">No projects yet</div>`;
    return;
  }

  list.innerHTML = projects
    .slice(0, 12)
    .map((p) => {
      const isActive = Number(activeProjectId) === Number(p.id);
      return `
        <a href="/project.html?id=${p.id}" class="sidebar-project-link ${isActive ? 'active' : ''}" title="${escapeHtml(p.title)}">
          <span class="project-dot"></span>
          <span class="sidebar-project-name">${escapeHtml(p.title)}</span>
        </a>
      `;
    })
    .join('');
}

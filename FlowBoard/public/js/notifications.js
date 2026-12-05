import { apiFetch, escapeHtml, formatRelativeTime, getInitials, showToast } from '/js/api.js';
import { getSocket } from '/js/socketClient.js';

let notificationsState = [];
let unreadCountState = 0;

function renderNotifications() {
  const badge = document.getElementById('notifBadge');
  const list = document.getElementById('notifList');
  if (!badge || !list) return;

  if (unreadCountState > 0) {
    badge.textContent = unreadCountState > 99 ? '99+' : String(unreadCountState);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  if (notificationsState.length === 0) {
    list.innerHTML = `<div class="notif-empty">You're all caught up! No unread notifications.</div>`;
    return;
  }

  list.innerHTML = notificationsState
    .map(
      (n) => `
      <div class="notif-item ${n.is_read ? '' : 'unread'}" data-notif-id="${n.id}" data-project-id="${n.project_id}" data-task-id="${n.task_id || ''}">
        <span class="avatar avatar-sm" style="background-color: ${escapeHtml(n.actor_color || '#4f46e5')};">
          ${escapeHtml(getInitials(n.actor_name || 'FB'))}
        </span>
        <div class="notif-item-body">
          <div class="notif-message">${escapeHtml(n.message)}</div>
          <div class="notif-meta">${escapeHtml(n.project_title || '')} · ${formatRelativeTime(n.created_at)}</div>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('.notif-item').forEach((item) => {
    item.addEventListener('click', async () => {
      const notifId = item.getAttribute('data-notif-id');
      const projectId = item.getAttribute('data-project-id');
      const taskId = item.getAttribute('data-task-id');

      try {
        await apiFetch(`/api/notifications/${notifId}/read`, { method: 'PATCH' });
        notificationsState = notificationsState.filter((n) => String(n.id) !== String(notifId));
        unreadCountState = Math.max(0, unreadCountState - 1);
        renderNotifications();
      } catch (_) {}

      if (projectId) {
        const target = taskId
          ? `/project.html?id=${projectId}&task=${taskId}`
          : `/project.html?id=${projectId}`;
        window.location.href = target;
      }
    });
  });
}

export async function loadNotifications() {
  try {
    const data = await apiFetch('/api/notifications');
    notificationsState = data.notifications || [];
    unreadCountState = data.unreadCount || 0;
    renderNotifications();
  } catch (err) {
    console.error('[Notifications] Failed to fetch:', err.message);
  }
}

export function initNotifications() {
  const bellBtn = document.getElementById('notifBellBtn');
  const dropdown = document.getElementById('notifDropdown');
  const markAllBtn = document.getElementById('notifMarkAllBtn');

  if (bellBtn && dropdown) {
    bellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = dropdown.classList.toggle('open');
      bellBtn.setAttribute('aria-expanded', String(isOpen));
    });

    document.addEventListener('click', (e) => {
      if (!dropdown.contains(e.target) && !bellBtn.contains(e.target)) {
        dropdown.classList.remove('open');
        bellBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  if (markAllBtn) {
    markAllBtn.addEventListener('click', async () => {
      try {
        await apiFetch('/api/notifications/read-all', { method: 'PATCH' });
        notificationsState = [];
        unreadCountState = 0;
        renderNotifications();
        showToast({ title: 'Notifications cleared', message: 'All alerts marked as read.', type: 'success' });
      } catch (err) {
        showToast({ title: 'Error', message: err.message, type: 'error' });
      }
    });
  }

  // Subscribe to real-time personal alerts
  const socket = getSocket();
  if (socket) {
    socket.on('notify_user', (notification) => {
      unreadCountState += 1;
      notificationsState.unshift(notification);
      renderNotifications();
      showToast({
        title: 'New Notification',
        message: notification.message,
        type: 'info',
      });
    });
  }

  loadNotifications();
}

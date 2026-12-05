import { apiFetch, getInitials, initAppShell, showToast } from '/js/api.js';
import { initNotifications } from '/js/notifications.js';

const SWATCH_COLORS = [
  '#4f46e5',
  '#0d9488',
  '#db2777',
  '#d97706',
  '#2563eb',
  '#7c3aed',
  '#059669',
  '#dc2626',
];

let selectedColor = '#4f46e5';

function renderPreview(name, email, color) {
  const avatar = document.getElementById('profilePreviewAvatar');
  avatar.textContent = getInitials(name);
  avatar.style.backgroundColor = color;
  document.getElementById('profilePreviewName').textContent = name;
  document.getElementById('profilePreviewEmail').textContent = email;

  const sidebarAvatar = document.getElementById('sidebarUserAvatar');
  const sidebarName = document.getElementById('sidebarUserName');
  if (sidebarAvatar) {
    sidebarAvatar.textContent = getInitials(name);
    sidebarAvatar.style.backgroundColor = color;
  }
  if (sidebarName) sidebarName.textContent = name;
}

function renderSwatches(email) {
  const container = document.getElementById('colorSwatches');
  container.innerHTML = SWATCH_COLORS.map(
    (hex) => `
    <button
      type="button"
      class="color-swatch ${hex.toLowerCase() === selectedColor.toLowerCase() ? 'selected' : ''}"
      style="background-color: ${hex};"
      data-color="${hex}"
      aria-label="Select color ${hex}"
    ></button>
  `
  ).join('');

  container.querySelectorAll('.color-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedColor = btn.getAttribute('data-color');
      renderSwatches(email);
      renderPreview(document.getElementById('profileName').value.trim() || 'User', email, selectedColor);
    });
  });
}

async function bootstrapProfile() {
  try {
    const user = await initAppShell();
    initNotifications();

    selectedColor = user.avatar_color || '#4f46e5';
    document.getElementById('profileName').value = user.name;
    renderPreview(user.name, user.email, selectedColor);
    renderSwatches(user.email);

    if (user.created_at) {
      const joined = new Date(user.created_at).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
      document.getElementById('profileMemberSince').textContent = `Member since ${joined}`;
    }

    const form = document.getElementById('profileForm');
    const alertBox = document.getElementById('profileAlert');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      alertBox.className = 'alert-banner hidden';

      const name = document.getElementById('profileName').value.trim();
      const currentPassword = document.getElementById('currentPassword').value;
      const newPassword = document.getElementById('newPassword').value;
      const saveBtn = document.getElementById('saveProfileBtn');

      try {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';

        const res = await apiFetch('/api/users/profile', {
          method: 'PUT',
          body: JSON.stringify({
            name,
            avatar_color: selectedColor,
            currentPassword: currentPassword || undefined,
            newPassword: newPassword || undefined,
          }),
        });

        renderPreview(res.user.name, res.user.email, res.user.avatar_color);
        document.getElementById('currentPassword').value = '';
        document.getElementById('newPassword').value = '';

        alertBox.textContent = 'Profile settings updated successfully.';
        alertBox.className = 'alert-banner alert-success';
        showToast({ title: 'Profile updated', message: 'Your settings were saved.', type: 'success' });
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.className = 'alert-banner alert-error';
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Profile Settings';
      }
    });
  } catch (err) {
    console.error('[Profile] Error loading settings:', err);
  }
}

bootstrapProfile();

const { pool } = require('../../database/db');

/**
 * GET /api/notifications
 */
async function listNotifications(req, res, next) {
  try {
    const userId = req.session.user.id;
    const includeRead = req.query.all === 'true';

    const whereClause = includeRead
      ? 'n.user_id = ?'
      : 'n.user_id = ? AND n.is_read = FALSE';

    const [notifications] = await pool.query(
      `SELECT n.id, n.user_id, n.actor_id, n.project_id, n.task_id, n.type, n.message,
              n.is_read, n.created_at,
              a.name AS actor_name, a.avatar_color AS actor_color,
              p.title AS project_title
       FROM notifications n
       INNER JOIN users a ON a.id = n.actor_id
       INNER JOIN projects p ON p.id = n.project_id
       WHERE ${whereClause}
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT 30`,
      [userId]
    );

    const [countRows] = await pool.query(
      'SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = FALSE',
      [userId]
    );

    return res.json({
      notifications: notifications.map((n) => ({ ...n, is_read: Boolean(n.is_read) })),
      unreadCount: Number(countRows[0]?.unread_count) || 0,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/notifications/:id/read
 */
async function markAsRead(req, res, next) {
  try {
    const notifId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(notifId) || notifId <= 0) {
      return res.status(400).json({ error: 'Invalid notification ID.' });
    }

    const [result] = await pool.query(
      'UPDATE notifications SET is_read = TRUE WHERE id = ? AND user_id = ?',
      [notifId, req.session.user.id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Notification not found.' });
    }

    return res.json({ message: 'Notification marked as read.' });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/notifications/read-all
 */
async function markAllAsRead(req, res, next) {
  try {
    await pool.query(
      'UPDATE notifications SET is_read = TRUE WHERE user_id = ? AND is_read = FALSE',
      [req.session.user.id]
    );
    return res.json({ message: 'All notifications marked as read.' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listNotifications,
  markAsRead,
  markAllAsRead,
};

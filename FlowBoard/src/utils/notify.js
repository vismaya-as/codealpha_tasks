const { pool } = require('../../database/db');

/**
 * Persists notifications for target recipients and pushes real-time Socket.IO alerts.
 */
async function dispatchNotifications({ io, recipientIds, actorId, projectId, taskId = null, type, message }) {
  const uniqueTargets = [...new Set(recipientIds.filter((id) => Number.isInteger(id) && id !== actorId))];
  if (uniqueTargets.length === 0) return [];

  const created = [];
  for (const userId of uniqueTargets) {
    const [result] = await pool.query(
      `INSERT INTO notifications (user_id, actor_id, project_id, task_id, type, message)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, actorId, projectId, taskId, type, message.slice(0, 255)]
    );

    const notification = {
      id: result.insertId,
      user_id: userId,
      actor_id: actorId,
      project_id: projectId,
      task_id: taskId,
      type,
      message: message.slice(0, 255),
      is_read: false,
      created_at: new Date().toISOString(),
    };
    created.push(notification);

    if (io) {
      io.to(`user_${userId}`).emit('notify_user', notification);
    }
  }
  return created;
}

module.exports = {
  dispatchNotifications,
};

const { pool } = require('../../database/db');
const { loadAuthorizedTask } = require('../middlewares/permissions');
const { dispatchNotifications } = require('../utils/notify');

/**
 * GET /api/tasks/:id/comments
 */
async function getComments(req, res, next) {
  try {
    const authResult = await loadAuthorizedTask(req.params.id, req.session.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ error: authResult.errorMessage });
    }

    const [comments] = await pool.query(
      `SELECT c.id, c.task_id, c.user_id, c.content, c.created_at,
              u.name AS author_name, u.email AS author_email, u.avatar_color AS author_color
       FROM comments c
       INNER JOIN users u ON u.id = c.user_id
       WHERE c.task_id = ?
       ORDER BY c.created_at ASC, c.id ASC`,
      [authResult.task.id]
    );

    return res.json({ comments });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/tasks/:id/comments
 */
async function addComment(req, res, next) {
  try {
    const authResult = await loadAuthorizedTask(req.params.id, req.session.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ error: authResult.errorMessage });
    }

    const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      return res.status(400).json({ error: 'Comment content cannot be empty.' });
    }
    if (content.length > 2000) {
      return res.status(400).json({ error: 'Comment cannot exceed 2000 characters.' });
    }

    const task = authResult.task;
    const userId = req.session.user.id;

    const [result] = await pool.query(
      'INSERT INTO comments (task_id, user_id, content) VALUES (?, ?, ?)',
      [task.id, userId, content]
    );

    const [rows] = await pool.query(
      `SELECT c.id, c.task_id, c.user_id, c.content, c.created_at,
              u.name AS author_name, u.email AS author_email, u.avatar_color AS author_color
       FROM comments c
       INNER JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`,
      [result.insertId]
    );

    const comment = rows[0];
    const io = req.app.get('io');

    if (io) {
      io.to(`project_${task.project_id}`).emit('new_comment', {
        taskId: task.id,
        projectId: task.project_id,
        comment,
      });
    }

    await dispatchNotifications({
      io,
      recipientIds: [task.assigned_to, task.created_by].filter(Boolean),
      actorId: userId,
      projectId: task.project_id,
      taskId: task.id,
      type: 'comment_added',
      message: `${req.session.user.name} commented on "${task.title}"`,
    });

    return res.status(201).json({ comment });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getComments,
  addComment,
};

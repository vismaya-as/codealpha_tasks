const { pool } = require('../../database/db');
const { loadAuthorizedTask } = require('../middlewares/permissions');
const { dispatchNotifications } = require('../utils/notify');

const VALID_STATUSES = ['todo', 'in_progress', 'completed'];
const VALID_PRIORITIES = ['low', 'medium', 'high'];
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_LABELS = {
  todo: 'To Do',
  in_progress: 'In Progress',
  completed: 'Completed',
};

/**
 * Fetches a single hydrated task row with assignee, creator, and comment count.
 */
async function fetchHydratedTask(taskId) {
  const [rows] = await pool.query(
    `SELECT t.id, t.project_id, t.title, t.description, t.status, t.priority,
            t.due_date, t.assigned_to, t.created_by, t.order_index, t.created_at, t.updated_at,
            au.name AS assignee_name, au.email AS assignee_email, au.avatar_color AS assignee_color,
            cu.name AS creator_name,
            (SELECT COUNT(*) FROM comments c WHERE c.task_id = t.id) AS comment_count
     FROM tasks t
     LEFT JOIN users au ON au.id = t.assigned_to
     INNER JOIN users cu ON cu.id = t.created_by
     WHERE t.id = ?`,
    [taskId]
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    ...row,
    comment_count: Number(row.comment_count) || 0,
  };
}

/**
 * Verifies an optional assignee ID belongs to the target project.
 */
async function validateAssignee(projectId, assignedToRaw) {
  if (assignedToRaw === null || assignedToRaw === undefined || assignedToRaw === '') {
    return { valid: true, assigneeId: null };
  }
  const assigneeId = Number.parseInt(assignedToRaw, 10);
  if (!Number.isInteger(assigneeId) || assigneeId <= 0) {
    return { valid: false, error: 'Invalid assignee user ID.' };
  }
  const [rows] = await pool.query(
    'SELECT user_id FROM project_members WHERE project_id = ? AND user_id = ?',
    [projectId, assigneeId]
  );
  if (rows.length === 0) {
    return { valid: false, error: 'Assignee must be a member of this project.' };
  }
  return { valid: true, assigneeId };
}

/**
 * GET /api/projects/:id/tasks
 */
async function listTasks(req, res, next) {
  try {
    const conditions = ['t.project_id = ?'];
    const params = [req.projectId];

    if (req.query.status && VALID_STATUSES.includes(req.query.status)) {
      conditions.push('t.status = ?');
      params.push(req.query.status);
    }
    if (req.query.priority && VALID_PRIORITIES.includes(req.query.priority)) {
      conditions.push('t.priority = ?');
      params.push(req.query.priority);
    }
    if (req.query.assigned_to) {
      const assignedTo = Number.parseInt(req.query.assigned_to, 10);
      if (Number.isInteger(assignedTo) && assignedTo > 0) {
        conditions.push('t.assigned_to = ?');
        params.push(assignedTo);
      }
    }
    if (typeof req.query.q === 'string' && req.query.q.trim() !== '') {
      const like = `%${req.query.q.trim()}%`;
      conditions.push('(t.title LIKE ? OR t.description LIKE ?)');
      params.push(like, like);
    }

    const [rows] = await pool.query(
      `SELECT t.id, t.project_id, t.title, t.description, t.status, t.priority,
              t.due_date, t.assigned_to, t.created_by, t.order_index, t.created_at, t.updated_at,
              au.name AS assignee_name, au.email AS assignee_email, au.avatar_color AS assignee_color,
              cu.name AS creator_name,
              COUNT(c.id) AS comment_count
       FROM tasks t
       LEFT JOIN users au ON au.id = t.assigned_to
       INNER JOIN users cu ON cu.id = t.created_by
       LEFT JOIN comments c ON c.task_id = t.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY t.id, au.name, au.email, au.avatar_color, cu.name
       ORDER BY FIELD(t.status, 'todo', 'in_progress', 'completed'), t.order_index ASC, t.id ASC`,
      params
    );

    const tasks = rows.map((row) => ({
      ...row,
      comment_count: Number(row.comment_count) || 0,
    }));

    return res.json({ tasks });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/projects/:id/tasks
 */
async function createTask(req, res, next) {
  try {
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const status = req.body.status || 'todo';
    const priority = req.body.priority || 'medium';
    const dueDate = typeof req.body.due_date === 'string' && req.body.due_date.trim() !== ''
      ? req.body.due_date.trim()
      : null;

    if (title.length < 1 || title.length > 200) {
      return res.status(400).json({ error: 'Task title must be between 1 and 200 characters.' });
    }
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status. Use todo, in_progress, or completed.' });
    }
    if (!VALID_PRIORITIES.includes(priority)) {
      return res.status(400).json({ error: 'Invalid priority. Use low, medium, or high.' });
    }
    if (dueDate && !DATE_REGEX.test(dueDate)) {
      return res.status(400).json({ error: 'Due date must be in YYYY-MM-DD format.' });
    }

    const assigneeCheck = await validateAssignee(req.projectId, req.body.assigned_to);
    if (!assigneeCheck.valid) {
      return res.status(400).json({ error: assigneeCheck.error });
    }

    const [maxRows] = await pool.query(
      'SELECT COALESCE(MAX(order_index), -1) + 1 AS next_order FROM tasks WHERE project_id = ? AND status = ?',
      [req.projectId, status]
    );
    const nextOrder = maxRows[0]?.next_order ?? 0;

    const [result] = await pool.query(
      `INSERT INTO tasks (project_id, title, description, status, priority, due_date, assigned_to, created_by, order_index)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.projectId,
        title,
        description || null,
        status,
        priority,
        dueDate,
        assigneeCheck.assigneeId,
        req.session.user.id,
        nextOrder,
      ]
    );

    const task = await fetchHydratedTask(result.insertId);
    const io = req.app.get('io');

    if (io) {
      io.to(`project_${req.projectId}`).emit('task_created', { task });
    }

    if (assigneeCheck.assigneeId && assigneeCheck.assigneeId !== req.session.user.id) {
      await dispatchNotifications({
        io,
        recipientIds: [assigneeCheck.assigneeId],
        actorId: req.session.user.id,
        projectId: req.projectId,
        taskId: task.id,
        type: 'task_assigned',
        message: `${req.session.user.name} assigned you to "${task.title}"`,
      });
    }

    return res.status(201).json({ task });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/tasks/:id
 */
async function getTask(req, res, next) {
  try {
    const authResult = await loadAuthorizedTask(req.params.id, req.session.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ error: authResult.errorMessage });
    }

    const task = await fetchHydratedTask(authResult.task.id);
    const [comments] = await pool.query(
      `SELECT c.id, c.task_id, c.user_id, c.content, c.created_at,
              u.name AS author_name, u.email AS author_email, u.avatar_color AS author_color
       FROM comments c
       INNER JOIN users u ON u.id = c.user_id
       WHERE c.task_id = ?
       ORDER BY c.created_at ASC, c.id ASC`,
      [task.id]
    );

    return res.json({ task, comments });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/tasks/:id
 */
async function updateTask(req, res, next) {
  try {
    const authResult = await loadAuthorizedTask(req.params.id, req.session.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ error: authResult.errorMessage });
    }

    const existing = authResult.task;
    const title = req.body.title !== undefined
      ? (typeof req.body.title === 'string' ? req.body.title.trim() : '')
      : existing.title;
    const description = req.body.description !== undefined
      ? (typeof req.body.description === 'string' ? req.body.description.trim() : '')
      : (existing.description || '');
    const status = req.body.status !== undefined ? req.body.status : existing.status;
    const priority = req.body.priority !== undefined ? req.body.priority : existing.priority;
    const dueDate = req.body.due_date !== undefined
      ? (typeof req.body.due_date === 'string' && req.body.due_date.trim() !== '' ? req.body.due_date.trim() : null)
      : existing.due_date;

    if (title.length < 1 || title.length > 200) {
      return res.status(400).json({ error: 'Task title must be between 1 and 200 characters.' });
    }
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid task status.' });
    }
    if (!VALID_PRIORITIES.includes(priority)) {
      return res.status(400).json({ error: 'Invalid task priority.' });
    }
    if (dueDate && !DATE_REGEX.test(dueDate)) {
      return res.status(400).json({ error: 'Due date must be in YYYY-MM-DD format.' });
    }

    let nextAssigneeId = existing.assigned_to;
    if (req.body.assigned_to !== undefined) {
      const assigneeCheck = await validateAssignee(existing.project_id, req.body.assigned_to);
      if (!assigneeCheck.valid) {
        return res.status(400).json({ error: assigneeCheck.error });
      }
      nextAssigneeId = assigneeCheck.assigneeId;
    }

    await pool.query(
      `UPDATE tasks
       SET title = ?, description = ?, status = ?, priority = ?, due_date = ?, assigned_to = ?
       WHERE id = ?`,
      [title, description || null, status, priority, dueDate, nextAssigneeId, existing.id]
    );

    const task = await fetchHydratedTask(existing.id);
    const io = req.app.get('io');

    if (io) {
      io.to(`project_${existing.project_id}`).emit('task_updated', { task });
    }

    if (nextAssigneeId && nextAssigneeId !== existing.assigned_to && nextAssigneeId !== req.session.user.id) {
      await dispatchNotifications({
        io,
        recipientIds: [nextAssigneeId],
        actorId: req.session.user.id,
        projectId: existing.project_id,
        taskId: task.id,
        type: 'task_assigned',
        message: `${req.session.user.name} assigned you to "${task.title}"`,
      });
    }

    if (status !== existing.status) {
      await dispatchNotifications({
        io,
        recipientIds: [existing.created_by, nextAssigneeId].filter(Boolean),
        actorId: req.session.user.id,
        projectId: existing.project_id,
        taskId: task.id,
        type: 'task_status_changed',
        message: `${req.session.user.name} moved "${task.title}" to ${STATUS_LABELS[status]}`,
      });
    }

    return res.json({ task });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/tasks/:id/status
 */
async function updateTaskStatus(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const authResult = await loadAuthorizedTask(req.params.id, req.session.user.id);
    if (authResult.errorStatus) {
      conn.release();
      return res.status(authResult.errorStatus).json({ error: authResult.errorMessage });
    }

    const existing = authResult.task;
    const status = req.body.status;
    if (!VALID_STATUSES.includes(status)) {
      conn.release();
      return res.status(400).json({ error: 'Invalid status. Use todo, in_progress, or completed.' });
    }

    const requestedIndex = req.body.order_index !== undefined
      ? Number.parseInt(req.body.order_index, 10)
      : null;

    await conn.beginTransaction();

    // Reorder target column cleanly
    const [targetColumnTasks] = await conn.query(
      'SELECT id FROM tasks WHERE project_id = ? AND status = ? AND id != ? ORDER BY order_index ASC, id ASC',
      [existing.project_id, status, existing.id]
    );

    const orderedIds = targetColumnTasks.map((t) => t.id);
    const insertIndex = Number.isInteger(requestedIndex) && requestedIndex >= 0
      ? Math.min(requestedIndex, orderedIds.length)
      : orderedIds.length;
    orderedIds.splice(insertIndex, 0, existing.id);

    await conn.query('UPDATE tasks SET status = ?, order_index = ? WHERE id = ?', [
      status,
      insertIndex,
      existing.id,
    ]);

    for (let idx = 0; idx < orderedIds.length; idx += 1) {
      await conn.query('UPDATE tasks SET order_index = ? WHERE id = ?', [idx, orderedIds[idx]]);
    }

    await conn.commit();
    conn.release();

    const task = await fetchHydratedTask(existing.id);
    const io = req.app.get('io');

    if (io) {
      io.to(`project_${existing.project_id}`).emit('task_status_changed', {
        task,
        previousStatus: existing.status,
      });
    }

    if (status !== existing.status) {
      await dispatchNotifications({
        io,
        recipientIds: [existing.created_by, existing.assigned_to].filter(Boolean),
        actorId: req.session.user.id,
        projectId: existing.project_id,
        taskId: task.id,
        type: 'task_status_changed',
        message: `${req.session.user.name} moved "${task.title}" to ${STATUS_LABELS[status]}`,
      });
    }

    return res.json({ task });
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {}
    conn.release();
    return next(err);
  }
}

/**
 * DELETE /api/tasks/:id
 */
async function deleteTask(req, res, next) {
  try {
    const authResult = await loadAuthorizedTask(req.params.id, req.session.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ error: authResult.errorMessage });
    }

    const task = authResult.task;
    const userId = req.session.user.id;
    const canDelete =
      task.created_by === userId ||
      task.assigned_to === userId ||
      ['owner', 'admin'].includes(task.project_role);

    if (!canDelete) {
      return res.status(403).json({
        error: 'Only the creator, assignee, or a project owner/admin can delete this task.',
      });
    }

    await pool.query('DELETE FROM tasks WHERE id = ?', [task.id]);

    const io = req.app.get('io');
    if (io) {
      io.to(`project_${task.project_id}`).emit('task_deleted', {
        taskId: task.id,
        projectId: task.project_id,
      });
    }

    return res.json({ message: 'Task deleted successfully.' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listTasks,
  createTask,
  getTask,
  updateTask,
  updateTaskStatus,
  deleteTask,
};

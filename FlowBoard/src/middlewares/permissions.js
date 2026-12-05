const { pool } = require('../../database/db');

/**
 * Verifies that the authenticated user is a member of the target project
 * and optionally enforces specific project roles (e.g. ['owner', 'admin']).
 */
function requireProjectMember(allowedRoles = null) {
  return async (req, res, next) => {
    try {
      const rawId = req.params.projectId || req.params.id;
      const projectId = Number.parseInt(rawId, 10);

      if (!Number.isInteger(projectId) || projectId <= 0) {
        return res.status(400).json({ error: 'Invalid project ID.' });
      }

      const [projectRows] = await pool.query(
        'SELECT id, owner_id FROM projects WHERE id = ?',
        [projectId]
      );
      if (projectRows.length === 0) {
        return res.status(404).json({ error: 'Project not found.' });
      }

      const [memberRows] = await pool.query(
        'SELECT role FROM project_members WHERE project_id = ? AND user_id = ?',
        [projectId, req.session.user.id]
      );
      if (memberRows.length === 0) {
        return res.status(403).json({ error: 'You do not have access to this project.' });
      }

      const role = memberRows[0].role;
      if (Array.isArray(allowedRoles) && !allowedRoles.includes(role)) {
        return res.status(403).json({
          error: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.`,
        });
      }

      req.projectId = projectId;
      req.projectRole = role;
      req.projectOwnerId = projectRows[0].owner_id;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Loads a task and verifies the requesting user is a member of its parent project.
 */
async function loadAuthorizedTask(taskId, userId) {
  const parsedId = Number.parseInt(taskId, 10);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    return { errorStatus: 400, errorMessage: 'Invalid task ID.' };
  }

  const [rows] = await pool.query(
    `SELECT t.*, pm.role AS project_role, p.title AS project_title
     FROM tasks t
     INNER JOIN projects p ON p.id = t.project_id
     LEFT JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = ?
     WHERE t.id = ?`,
    [userId, parsedId]
  );

  if (rows.length === 0) {
    return { errorStatus: 404, errorMessage: 'Task not found.' };
  }

  const task = rows[0];
  if (!task.project_role) {
    return { errorStatus: 403, errorMessage: 'You do not have access to this task.' };
  }

  return { task };
}

module.exports = {
  requireProjectMember,
  loadAuthorizedTask,
};

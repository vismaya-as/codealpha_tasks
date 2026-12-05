const { pool } = require('../../database/db');
const { dispatchNotifications } = require('../utils/notify');

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Helper to fetch hydrated project details + members + task counts.
 */
async function fetchProjectSummary(projectId, userId) {
  const [projects] = await pool.query(
    `SELECT p.id, p.title, p.description, p.deadline, p.owner_id, p.created_at, p.updated_at,
            pm.role AS my_role, u.name AS owner_name,
            COUNT(t.id) AS total_tasks,
            SUM(CASE WHEN t.status = 'todo' THEN 1 ELSE 0 END) AS todo_count,
            SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_count,
            SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed_count
     FROM projects p
     INNER JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
     INNER JOIN users u ON u.id = p.owner_id
     LEFT JOIN tasks t ON t.project_id = p.id
     WHERE p.id = ?
     GROUP BY p.id, pm.role, u.name`,
    [userId, projectId]
  );

  if (projects.length === 0) return null;

  const project = projects[0];
  const [members] = await pool.query(
    `SELECT u.id, u.name, u.email, u.avatar_color, pm.role, pm.joined_at
     FROM project_members pm
     INNER JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id = ?
     ORDER BY FIELD(pm.role, 'owner', 'admin', 'member'), u.name ASC`,
    [projectId]
  );

  return {
    ...project,
    total_tasks: Number(project.total_tasks) || 0,
    todo_count: Number(project.todo_count) || 0,
    in_progress_count: Number(project.in_progress_count) || 0,
    completed_count: Number(project.completed_count) || 0,
    members,
  };
}

/**
 * GET /api/projects
 */
async function listProjects(req, res, next) {
  try {
    const userId = req.session.user.id;
    const [projects] = await pool.query(
      `SELECT p.id, p.title, p.description, p.deadline, p.owner_id, p.created_at, p.updated_at,
              pm.role AS my_role, u.name AS owner_name,
              COUNT(t.id) AS total_tasks,
              SUM(CASE WHEN t.status = 'todo' THEN 1 ELSE 0 END) AS todo_count,
              SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_count,
              SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed_count
       FROM projects p
       INNER JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
       INNER JOIN users u ON u.id = p.owner_id
       LEFT JOIN tasks t ON t.project_id = p.id
       GROUP BY p.id, pm.role, u.name
       ORDER BY p.updated_at DESC, p.id DESC`,
      [userId]
    );

    if (projects.length === 0) {
      return res.json({ projects: [] });
    }

    const projectIds = projects.map((p) => p.id);
    const [memberRows] = await pool.query(
      `SELECT pm.project_id, u.id, u.name, u.email, u.avatar_color, pm.role
       FROM project_members pm
       INNER JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id IN (?)
       ORDER BY FIELD(pm.role, 'owner', 'admin', 'member'), u.name ASC`,
      [projectIds]
    );

    const membersByProject = new Map();
    for (const row of memberRows) {
      if (!membersByProject.has(row.project_id)) {
        membersByProject.set(row.project_id, []);
      }
      membersByProject.get(row.project_id).push({
        id: row.id,
        name: row.name,
        email: row.email,
        avatar_color: row.avatar_color,
        role: row.role,
      });
    }

    const formatted = projects.map((p) => ({
      ...p,
      total_tasks: Number(p.total_tasks) || 0,
      todo_count: Number(p.todo_count) || 0,
      in_progress_count: Number(p.in_progress_count) || 0,
      completed_count: Number(p.completed_count) || 0,
      members: membersByProject.get(p.id) || [],
    }));

    return res.json({ projects: formatted });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/projects/metrics
 */
async function getDashboardMetrics(req, res, next) {
  try {
    const userId = req.session.user.id;

    const [metricRows] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM project_members WHERE user_id = ?) AS total_projects,
         COUNT(CASE WHEN t.assigned_to = ? AND t.status != 'completed' THEN 1 END) AS my_tasks_due,
         COUNT(CASE WHEN t.status = 'in_progress' THEN 1 END) AS tasks_in_progress,
         COUNT(CASE WHEN t.status = 'completed' THEN 1 END) AS completed_tasks
       FROM project_members pm
       LEFT JOIN tasks t ON t.project_id = pm.project_id
       WHERE pm.user_id = ?`,
      [userId, userId, userId]
    );

    const [recentTasks] = await pool.query(
      `SELECT t.id, t.title, t.status, t.priority, t.due_date, t.updated_at,
              p.id AS project_id, p.title AS project_title,
              u.name AS assignee_name, u.avatar_color AS assignee_color
       FROM tasks t
       INNER JOIN projects p ON p.id = t.project_id
       INNER JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
       LEFT JOIN users u ON u.id = t.assigned_to
       ORDER BY t.updated_at DESC
       LIMIT 6`,
      [userId]
    );

    const row = metricRows[0] || {};
    return res.json({
      metrics: {
        totalProjects: Number(row.total_projects) || 0,
        myTasksDue: Number(row.my_tasks_due) || 0,
        tasksInProgress: Number(row.tasks_in_progress) || 0,
        completedTasks: Number(row.completed_tasks) || 0,
      },
      recentTasks,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/projects
 */
async function createProject(req, res, next) {
  const conn = await pool.getConnection();
  try {
    const userId = req.session.user.id;
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const deadline = typeof req.body.deadline === 'string' && req.body.deadline.trim() !== ''
      ? req.body.deadline.trim()
      : null;

    if (title.length < 2 || title.length > 150) {
      conn.release();
      return res.status(400).json({ error: 'Project title must be between 2 and 150 characters.' });
    }
    if (deadline && !DATE_REGEX.test(deadline)) {
      conn.release();
      return res.status(400).json({ error: 'Deadline must be in YYYY-MM-DD format.' });
    }

    await conn.beginTransaction();

    const [result] = await conn.query(
      'INSERT INTO projects (title, description, deadline, owner_id) VALUES (?, ?, ?, ?)',
      [title, description || null, deadline, userId]
    );
    const projectId = result.insertId;

    await conn.query(
      'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)',
      [projectId, userId, 'owner']
    );

    await conn.commit();
    conn.release();

    const project = await fetchProjectSummary(projectId, userId);
    return res.status(201).json({ project });
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {}
    conn.release();
    return next(err);
  }
}

/**
 * GET /api/projects/:id
 */
async function getProject(req, res, next) {
  try {
    const project = await fetchProjectSummary(req.projectId, req.session.user.id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    return res.json({ project });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/projects/:id
 */
async function updateProject(req, res, next) {
  try {
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const deadline = typeof req.body.deadline === 'string' && req.body.deadline.trim() !== ''
      ? req.body.deadline.trim()
      : null;

    if (title.length < 2 || title.length > 150) {
      return res.status(400).json({ error: 'Project title must be between 2 and 150 characters.' });
    }
    if (deadline && !DATE_REGEX.test(deadline)) {
      return res.status(400).json({ error: 'Deadline must be in YYYY-MM-DD format.' });
    }

    await pool.query(
      'UPDATE projects SET title = ?, description = ?, deadline = ? WHERE id = ?',
      [title, description || null, deadline, req.projectId]
    );

    const project = await fetchProjectSummary(req.projectId, req.session.user.id);
    const io = req.app.get('io');
    if (io) {
      io.to(`project_${req.projectId}`).emit('project_updated', { project });
    }

    return res.json({ project });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/projects/:id
 */
async function deleteProject(req, res, next) {
  try {
    await pool.query('DELETE FROM projects WHERE id = ?', [req.projectId]);
    const io = req.app.get('io');
    if (io) {
      io.to(`project_${req.projectId}`).emit('project_deleted', { projectId: req.projectId });
    }
    return res.json({ message: 'Project deleted successfully.' });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/projects/:id/members
 */
async function getMembers(req, res, next) {
  try {
    const [members] = await pool.query(
      `SELECT u.id, u.name, u.email, u.avatar_color, pm.role, pm.joined_at
       FROM project_members pm
       INNER JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ?
       ORDER BY FIELD(pm.role, 'owner', 'admin', 'member'), u.name ASC`,
      [req.projectId]
    );
    return res.json({ members });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/projects/:id/members
 */
async function addMember(req, res, next) {
  try {
    const rawUserId = req.body.userId ? Number.parseInt(req.body.userId, 10) : null;
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const requestedRole = req.body.role === 'admin' ? 'admin' : 'member';

    let userRows = [];
    if (Number.isInteger(rawUserId) && rawUserId > 0) {
      [userRows] = await pool.query(
        'SELECT id, name, email, avatar_color FROM users WHERE id = ?',
        [rawUserId]
      );
    } else if (email) {
      [userRows] = await pool.query(
        'SELECT id, name, email, avatar_color FROM users WHERE email = ?',
        [email]
      );
    } else {
      return res.status(400).json({ error: 'Provide a valid userId or email address.' });
    }

    if (userRows.length === 0) {
      return res.status(404).json({ error: 'Registered user not found.' });
    }

    const targetUser = userRows[0];
    const [existing] = await pool.query(
      'SELECT id FROM project_members WHERE project_id = ? AND user_id = ?',
      [req.projectId, targetUser.id]
    );
    if (existing.length > 0) {
      return res.status(409).json({ error: 'User is already a member of this project.' });
    }

    await pool.query(
      'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)',
      [req.projectId, targetUser.id, requestedRole]
    );

    const [projRows] = await pool.query('SELECT title FROM projects WHERE id = ?', [req.projectId]);
    const projectTitle = projRows[0]?.title || 'a project';
    const io = req.app.get('io');

    await dispatchNotifications({
      io,
      recipientIds: [targetUser.id],
      actorId: req.session.user.id,
      projectId: req.projectId,
      type: 'member_added',
      message: `${req.session.user.name} added you to "${projectTitle}"`,
    });

    const memberPayload = {
      ...targetUser,
      role: requestedRole,
      joined_at: new Date().toISOString(),
    };

    if (io) {
      io.to(`project_${req.projectId}`).emit('member_added', {
        projectId: req.projectId,
        member: memberPayload,
      });
    }

    return res.status(201).json({ member: memberPayload });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/projects/:id/members/:userId
 */
async function updateMemberRole(req, res, next) {
  try {
    const targetUserId = Number.parseInt(req.params.userId, 10);
    const nextRole = req.body.role;

    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    if (!['admin', 'member'].includes(nextRole)) {
      return res.status(400).json({ error: 'Role must be "admin" or "member".' });
    }

    const [rows] = await pool.query(
      'SELECT role FROM project_members WHERE project_id = ? AND user_id = ?',
      [req.projectId, targetUserId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Member not found in this project.' });
    }
    if (rows[0].role === 'owner') {
      return res.status(400).json({ error: 'Project owner role cannot be modified.' });
    }

    await pool.query(
      'UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?',
      [nextRole, req.projectId, targetUserId]
    );

    return res.json({ userId: targetUserId, role: nextRole });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/projects/:id/members/:userId
 */
async function removeMember(req, res, next) {
  try {
    const targetUserId = Number.parseInt(req.params.userId, 10);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }

    const [rows] = await pool.query(
      'SELECT role FROM project_members WHERE project_id = ? AND user_id = ?',
      [req.projectId, targetUserId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Member not found in this project.' });
    }

    const targetRole = rows[0].role;
    if (targetRole === 'owner') {
      return res.status(400).json({ error: 'Project owner cannot be removed.' });
    }
    if (req.projectRole === 'admin' && targetRole === 'admin' && targetUserId !== req.session.user.id) {
      return res.status(403).json({ error: 'Admins cannot remove other admins.' });
    }

    await pool.query(
      'UPDATE tasks SET assigned_to = NULL WHERE project_id = ? AND assigned_to = ?',
      [req.projectId, targetUserId]
    );
    await pool.query(
      'DELETE FROM project_members WHERE project_id = ? AND user_id = ?',
      [req.projectId, targetUserId]
    );

    const io = req.app.get('io');
    if (io) {
      io.to(`project_${req.projectId}`).emit('member_removed', {
        projectId: req.projectId,
        userId: targetUserId,
      });
    }

    return res.json({ message: 'Member removed from project.' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listProjects,
  getDashboardMetrics,
  createProject,
  getProject,
  updateProject,
  deleteProject,
  getMembers,
  addMember,
  updateMemberRole,
  removeMember,
};

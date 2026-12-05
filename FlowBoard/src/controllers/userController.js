const bcrypt = require('bcrypt');
const { pool } = require('../../database/db');

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/**
 * GET /api/users/search?q=email_or_name&projectId=optional
 */
async function searchUsers(req, res, next) {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const projectId = req.query.projectId ? Number.parseInt(req.query.projectId, 10) : null;

    if (query.length < 1) {
      return res.json({ users: [] });
    }

    const likeTerm = `%${query}%`;

    if (Number.isInteger(projectId) && projectId > 0) {
      const [rows] = await pool.query(
        `SELECT u.id, u.name, u.email, u.avatar_color,
                CASE WHEN pm.id IS NOT NULL THEN 1 ELSE 0 END AS is_member
         FROM users u
         LEFT JOIN project_members pm ON pm.user_id = u.id AND pm.project_id = ?
         WHERE u.name LIKE ? OR u.email LIKE ?
         ORDER BY is_member ASC, u.name ASC
         LIMIT 15`,
        [projectId, likeTerm, likeTerm]
      );
      return res.json({
        users: rows.map((u) => ({ ...u, is_member: Boolean(u.is_member) })),
      });
    }

    const [rows] = await pool.query(
      `SELECT id, name, email, avatar_color
       FROM users
       WHERE name LIKE ? OR email LIKE ?
       ORDER BY name ASC
       LIMIT 15`,
      [likeTerm, likeTerm]
    );
    return res.json({ users: rows });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/users/profile
 */
async function updateProfile(req, res, next) {
  try {
    const userId = req.session.user.id;
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const avatarColor = typeof req.body.avatar_color === 'string' ? req.body.avatar_color.trim() : '';
    const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';

    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ error: 'Name must be between 2 and 100 characters.' });
    }

    const [rows] = await pool.query(
      'SELECT id, name, email, password_hash, avatar_color FROM users WHERE id = ?',
      [userId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const dbUser = rows[0];
    const nextColor = HEX_COLOR_REGEX.test(avatarColor) ? avatarColor : dbUser.avatar_color;
    let nextPasswordHash = dbUser.password_hash;

    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Current password is required to set a new password.' });
      }
      const matches = await bcrypt.compare(currentPassword, dbUser.password_hash);
      if (!matches) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
      if (newPassword.length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters.' });
      }
      nextPasswordHash = await bcrypt.hash(newPassword, 10);
    }

    await pool.query(
      'UPDATE users SET name = ?, avatar_color = ?, password_hash = ? WHERE id = ?',
      [name, nextColor, nextPasswordHash, userId]
    );

    const updatedUser = {
      id: dbUser.id,
      name,
      email: dbUser.email,
      avatar_color: nextColor,
    };
    req.session.user = updatedUser;
    req.session.save((err) => {
      if (err) return next(err);
      return res.json({ user: updatedUser, message: 'Profile updated successfully.' });
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  searchUsers,
  updateProfile,
};

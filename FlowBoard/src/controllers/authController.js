const bcrypt = require('bcrypt');
const { pool } = require('../../database/db');

const AVATAR_PALETTE = [
  '#4f46e5',
  '#0d9488',
  '#db2777',
  '#d97706',
  '#2563eb',
  '#7c3aed',
  '#059669',
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/**
 * POST /api/auth/register
 */
async function register(req, res, next) {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const requestedColor = typeof req.body.avatar_color === 'string' ? req.body.avatar_color.trim() : '';

    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ error: 'Name must be between 2 and 100 characters.' });
    }
    if (!EMAIL_REGEX.test(email) || email.length > 191) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const avatarColor = HEX_COLOR_REGEX.test(requestedColor)
      ? requestedColor
      : AVATAR_PALETTE[Math.floor(Math.random() * AVATAR_PALETTE.length)];

    const passwordHash = await bcrypt.hash(password, 10);

    const [result] = await pool.query(
      'INSERT INTO users (name, email, password_hash, avatar_color) VALUES (?, ?, ?, ?)',
      [name, email, passwordHash, avatarColor]
    );

    const user = {
      id: result.insertId,
      name,
      email,
      avatar_color: avatarColor,
    };

    req.session.user = user;
    req.session.save((err) => {
      if (err) return next(err);
      return res.status(201).json({ user });
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/login
 */
async function login(req, res, next) {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const [rows] = await pool.query(
      'SELECT id, name, email, password_hash, avatar_color FROM users WHERE email = ?',
      [email]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const dbUser = rows[0];
    const isValid = await bcrypt.compare(password, dbUser.password_hash);
    if (!isValid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = {
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      avatar_color: dbUser.avatar_color,
    };

    req.session.user = user;
    req.session.save((err) => {
      if (err) return next(err);
      return res.json({ user });
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/logout
 */
function logout(req, res, next) {
  if (!req.session) {
    res.clearCookie('flowboard.sid');
    return res.json({ message: 'Logged out successfully.' });
  }
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('flowboard.sid');
    return res.json({ message: 'Logged out successfully.' });
  });
}

/**
 * GET /api/auth/me
 */
async function me(req, res, next) {
  try {
    if (!req.session || !req.session.user || !req.session.user.id) {
      return res.status(401).json({ error: 'Not authenticated.' });
    }

    const [rows] = await pool.query(
      'SELECT id, name, email, avatar_color, created_at FROM users WHERE id = ?',
      [req.session.user.id]
    );

    if (rows.length === 0) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: 'Session user no longer exists.' });
    }

    const user = rows[0];
    req.session.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      avatar_color: user.avatar_color,
    };

    return res.json({ user });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  register,
  login,
  logout,
  me,
};

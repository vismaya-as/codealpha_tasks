/**
 * Session authentication middleware for protected API routes.
 */
function requireAuth(req, res, next) {
  if (!req.session || !req.session.user || !req.session.user.id) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  return next();
}

module.exports = {
  requireAuth,
};

const { pool } = require('../../database/db');

/**
 * Registers Socket.IO connection handlers with session-backed room authorization.
 */
function registerSocketHandlers(io) {
  io.on('connection', (socket) => {
    const sessionUser = socket.request?.session?.user;
    if (!sessionUser || !sessionUser.id) {
      socket.disconnect(true);
      return;
    }

    const userId = sessionUser.id;
    socket.join(`user_${userId}`);

    socket.on('join_project', async (payload) => {
      try {
        const rawProjectId = typeof payload === 'object' && payload !== null ? payload.projectId : payload;
        const projectId = Number.parseInt(rawProjectId, 10);
        if (!Number.isInteger(projectId) || projectId <= 0) return;

        const [rows] = await pool.query(
          'SELECT id FROM project_members WHERE project_id = ? AND user_id = ?',
          [projectId, userId]
        );
        if (rows.length > 0) {
          socket.join(`project_${projectId}`);
          socket.emit('joined_project', { projectId });
        }
      } catch (err) {
        console.error('[Socket] Error joining project room:', err.message);
      }
    });

    socket.on('leave_project', (payload) => {
      const rawProjectId = typeof payload === 'object' && payload !== null ? payload.projectId : payload;
      const projectId = Number.parseInt(rawProjectId, 10);
      if (Number.isInteger(projectId) && projectId > 0) {
        socket.leave(`project_${projectId}`);
      }
    });
  });
}

module.exports = {
  registerSocketHandlers,
};

let socketInstance = null;

/**
 * Initializes or returns the singleton Socket.IO client connection.
 */
export function getSocket() {
  if (socketInstance) return socketInstance;
  if (typeof window.io !== 'function') {
    console.warn('[Socket] Socket.IO client script not loaded.');
    return null;
  }

  socketInstance = window.io({
    withCredentials: true,
    transports: ['websocket', 'polling'],
  });

  socketInstance.on('connect', () => {
    const pill = document.getElementById('socketStatusPill');
    if (pill) {
      pill.innerHTML = `<span class="live-dot"></span><span>Real-time Sync Active</span>`;
    }
  });

  socketInstance.on('disconnect', () => {
    const pill = document.getElementById('socketStatusPill');
    if (pill) {
      pill.innerHTML = `<span class="live-dot" style="background-color:#f59e0b;"></span><span>Reconnecting...</span>`;
    }
  });

  return socketInstance;
}

/**
 * Joins a project room for live Kanban board updates.
 */
export function joinProjectRoom(projectId) {
  const socket = getSocket();
  if (!socket || !projectId) return;

  const emitJoin = () => socket.emit('join_project', { projectId: Number(projectId) });
  if (socket.connected) {
    emitJoin();
  }
  socket.off('connect', emitJoin);
  socket.on('connect', emitJoin);
}

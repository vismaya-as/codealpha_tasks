require('dotenv').config();
const bcrypt = require('bcrypt');
const { pool, initializeDatabase } = require('./db');

function formatDateOffset(daysOffset) {
  const date = new Date();
  date.setDate(date.getDate() + daysOffset);
  return date.toISOString().split('T')[0];
}

async function seedDatabase() {
  await initializeDatabase();

  const shouldReset = process.argv.includes('--reset');
  const [existingDemo] = await pool.query('SELECT id FROM users WHERE email = ?', ['demo@codealpha.com']);

  if (existingDemo.length > 0 && !shouldReset) {
    console.log('[Seed] Demo data already exists. Run "npm run seed -- --reset" to recreate sample data.');
    return;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (shouldReset) {
      await conn.query('DELETE FROM notifications');
      await conn.query('DELETE FROM comments');
      await conn.query('DELETE FROM tasks');
      await conn.query('DELETE FROM project_members');
      await conn.query('DELETE FROM projects');
      await conn.query('DELETE FROM users');
    }

    const passwordHash = await bcrypt.hash('password123', 10);

    const seedUsers = [
      { name: 'Aarav Sharma', email: 'demo@codealpha.com', avatar_color: '#4f46e5' },
      { name: 'Priya Nair', email: 'priya@codealpha.com', avatar_color: '#0d9488' },
      { name: 'Marcus Chen', email: 'marcus@codealpha.com', avatar_color: '#db2777' },
      { name: 'Elena Rostova', email: 'elena@codealpha.com', avatar_color: '#d97706' },
    ];

    const userIds = {};
    for (const user of seedUsers) {
      const [res] = await conn.query(
        'INSERT INTO users (name, email, password_hash, avatar_color) VALUES (?, ?, ?, ?)',
        [user.name, user.email, passwordHash, user.avatar_color]
      );
      userIds[user.email] = res.insertId;
    }

    const demoId = userIds['demo@codealpha.com'];
    const priyaId = userIds['priya@codealpha.com'];
    const marcusId = userIds['marcus@codealpha.com'];
    const elenaId = userIds['elena@codealpha.com'];

    // Project 1: Q4 SaaS Platform Launch
    const [p1] = await conn.query(
      'INSERT INTO projects (title, description, deadline, owner_id) VALUES (?, ?, ?, ?)',
      [
        'FlowBoard v2.0 Launch',
        'End-to-end delivery for real-time Kanban workspace, billing integration, and enterprise onboarding.',
        formatDateOffset(14),
        demoId,
      ]
    );
    const p1Id = p1.insertId;

    await conn.query(
      'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?)',
      [
        p1Id, demoId, 'owner',
        p1Id, priyaId, 'admin',
        p1Id, marcusId, 'member',
        p1Id, elenaId, 'member',
      ]
    );

    // Project 2: Mobile Companion App
    const [p2] = await conn.query(
      'INSERT INTO projects (title, description, deadline, owner_id) VALUES (?, ?, ?, ?)',
      [
        'Mobile Companion Redesign',
        'Responsive design refresh, push notification service, and offline-ready task caching.',
        formatDateOffset(25),
        priyaId,
      ]
    );
    const p2Id = p2.insertId;

    await conn.query(
      'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
      [
        p2Id, priyaId, 'owner',
        p2Id, demoId, 'admin',
        p2Id, marcusId, 'member',
      ]
    );

    // Project 3: Security & API Hardening
    const [p3] = await conn.query(
      'INSERT INTO projects (title, description, deadline, owner_id) VALUES (?, ?, ?, ?)',
      [
        'API Gateway & SOC2 Readiness',
        'Rate limiting, session cookie hardening, audit trails, and automated integration coverage.',
        formatDateOffset(7),
        demoId,
      ]
    );
    const p3Id = p3.insertId;

    await conn.query(
      'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)',
      [
        p3Id, demoId, 'owner',
        p3Id, elenaId, 'member',
      ]
    );

    const tasks = [
      // Project 1 tasks across all 3 columns
      {
        project_id: p1Id,
        title: 'Finalize real-time Socket.IO room presence',
        description: 'Broadcast task moves and comments immediately to active workspace members without page reloads.',
        status: 'completed',
        priority: 'high',
        due_date: formatDateOffset(-1),
        assigned_to: demoId,
        created_by: demoId,
        order_index: 0,
      },
      {
        project_id: p1Id,
        title: 'Design enterprise pricing & landing hero',
        description: 'Craft responsive hero section with interactive board mockup, feature highlights, and clear CTAs.',
        status: 'completed',
        priority: 'medium',
        due_date: formatDateOffset(1),
        assigned_to: elenaId,
        created_by: demoId,
        order_index: 1,
      },
      {
        project_id: p1Id,
        title: 'Implement HTML5 drag-and-drop card reordering',
        description: 'Support cross-column card moves with optimistic UI feedback and backend order persistence.',
        status: 'in_progress',
        priority: 'high',
        due_date: formatDateOffset(3),
        assigned_to: demoId,
        created_by: priyaId,
        order_index: 0,
      },
      {
        project_id: p1Id,
        title: 'Audit role-based permissions on project endpoints',
        description: 'Ensure only owners/admins can invite members or edit deadlines, and only owners can delete projects.',
        status: 'in_progress',
        priority: 'high',
        due_date: formatDateOffset(-2), // Intentionally overdue to demonstrate overdue alert styling
        assigned_to: marcusId,
        created_by: demoId,
        order_index: 1,
      },
      {
        project_id: p1Id,
        title: 'Add keyboard shortcuts for quick task creation',
        description: 'Pressing "N" in Kanban view opens the New Task modal with focus on the title field.',
        status: 'todo',
        priority: 'low',
        due_date: formatDateOffset(8),
        assigned_to: priyaId,
        created_by: demoId,
        order_index: 0,
      },
      {
        project_id: p1Id,
        title: 'Prepare customer onboarding checklist template',
        description: 'Seed default starter tasks for newly registered workspaces to shorten time-to-value.',
        status: 'todo',
        priority: 'medium',
        due_date: formatDateOffset(11),
        assigned_to: elenaId,
        created_by: priyaId,
        order_index: 1,
      },
      // Project 2 tasks
      {
        project_id: p2Id,
        title: 'Refine mobile drawer navigation & breakpoints',
        description: 'Ensure sidebar collapses smoothly under 900px with accessible focus management.',
        status: 'completed',
        priority: 'medium',
        due_date: formatDateOffset(0),
        assigned_to: priyaId,
        created_by: priyaId,
        order_index: 0,
      },
      {
        project_id: p2Id,
        title: 'Build notification dropdown with live unread count',
        description: 'Sync unread notifications over Socket.IO and support one-click mark all as read.',
        status: 'in_progress',
        priority: 'high',
        due_date: formatDateOffset(4),
        assigned_to: demoId,
        created_by: priyaId,
        order_index: 0,
      },
      {
        project_id: p2Id,
        title: 'Conduct accessibility contrast review on badges',
        description: 'Verify WCAG AA contrast across light/dark surfaces for priority and status badges.',
        status: 'todo',
        priority: 'medium',
        due_date: formatDateOffset(12),
        assigned_to: marcusId,
        created_by: priyaId,
        order_index: 0,
      },
      // Project 3 tasks
      {
        project_id: p3Id,
        title: 'Harden express-session cookie flags',
        description: 'Configure HttpOnly, SameSite=Lax, and production Secure flags via environment settings.',
        status: 'completed',
        priority: 'high',
        due_date: formatDateOffset(-3),
        assigned_to: demoId,
        created_by: demoId,
        order_index: 0,
      },
      {
        project_id: p3Id,
        title: 'Validate parameterized SQL queries across controllers',
        description: 'Confirm every mysql2 query uses placeholders with zero string interpolation.',
        status: 'todo',
        priority: 'high',
        due_date: formatDateOffset(5),
        assigned_to: elenaId,
        created_by: demoId,
        order_index: 0,
      },
    ];

    const insertedTaskIds = [];
    for (const task of tasks) {
      const [tRes] = await conn.query(
        `INSERT INTO tasks (project_id, title, description, status, priority, due_date, assigned_to, created_by, order_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          task.project_id,
          task.title,
          task.description,
          task.status,
          task.priority,
          task.due_date,
          task.assigned_to,
          task.created_by,
          task.order_index,
        ]
      );
      insertedTaskIds.push(tRes.insertId);
    }

    // Seed comments on key tasks
    const comments = [
      {
        task_id: insertedTaskIds[2],
        user_id: priyaId,
        content: 'Make sure dragging over an empty column highlights the full drop zone cleanly.',
      },
      {
        task_id: insertedTaskIds[2],
        user_id: demoId,
        content: 'Added optimistic card movement + rollback if the PATCH request fails. Testing cross-tab sync next.',
      },
      {
        task_id: insertedTaskIds[3],
        user_id: marcusId,
        content: 'Verified member removal blocks removing the project owner and returns 403 for standard members.',
      },
      {
        task_id: insertedTaskIds[7],
        user_id: priyaId,
        content: 'Can we also show a floating toast in the bottom-right when a new live notification arrives?',
      },
    ];

    for (const comment of comments) {
      await conn.query(
        'INSERT INTO comments (task_id, user_id, content) VALUES (?, ?, ?)',
        [comment.task_id, comment.user_id, comment.content]
      );
    }

    // Seed unread notifications for demo user
    const notifications = [
      {
        user_id: demoId,
        actor_id: priyaId,
        project_id: p1Id,
        task_id: insertedTaskIds[2],
        type: 'comment_added',
        message: 'Priya Nair commented on "Implement HTML5 drag-and-drop card reordering"',
      },
      {
        user_id: demoId,
        actor_id: priyaId,
        project_id: p2Id,
        task_id: insertedTaskIds[7],
        type: 'task_assigned',
        message: 'Priya Nair assigned you to "Build notification dropdown with live unread count"',
      },
      {
        user_id: demoId,
        actor_id: marcusId,
        project_id: p1Id,
        task_id: insertedTaskIds[3],
        type: 'comment_added',
        message: 'Marcus Chen commented on "Audit role-based permissions on project endpoints"',
      },
    ];

    for (const notif of notifications) {
      await conn.query(
        'INSERT INTO notifications (user_id, actor_id, project_id, task_id, type, message) VALUES (?, ?, ?, ?, ?, ?)',
        [notif.user_id, notif.actor_id, notif.project_id, notif.task_id, notif.type, notif.message]
      );
    }

    await conn.commit();
    console.log('[Seed] Sample projects, users, tasks, comments, and notifications seeded successfully.');
    console.log('[Seed] Demo login -> Email: demo@codealpha.com | Password: password123');
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

if (require.main === module) {
  seedDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed] Failed:', err.message);
      process.exit(1);
    });
}

module.exports = { seedDatabase };

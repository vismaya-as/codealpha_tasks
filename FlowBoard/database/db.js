const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const DB_CONFIG = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'codealpha_pm',
};

const REQUIRED_TABLES = [
  'users',
  'projects',
  'project_members',
  'tasks',
  'comments',
  'notifications',
];

const pool = mysql.createPool({
  host: DB_CONFIG.host,
  port: DB_CONFIG.port,
  user: DB_CONFIG.user,
  password: DB_CONFIG.password,
  database: DB_CONFIG.database,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: 'Z',
  dateStrings: ['DATE'],
});

/**
 * Ensures the target database exists and runs init.sql if any required tables are missing.
 */
async function initializeDatabase() {
  if (!/^[a-zA-Z0-9_]+$/.test(DB_CONFIG.database)) {
    throw new Error('Invalid DB_NAME: only alphanumeric characters and underscores are allowed.');
  }

  const bootstrapConn = await mysql.createConnection({
    host: DB_CONFIG.host,
    port: DB_CONFIG.port,
    user: DB_CONFIG.user,
    password: DB_CONFIG.password,
    multipleStatements: true,
  });

  try {
    await bootstrapConn.query(
      `CREATE DATABASE IF NOT EXISTS \`${DB_CONFIG.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await bootstrapConn.query(`USE \`${DB_CONFIG.database}\``);

    const [existingRows] = await bootstrapConn.query(
      `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?`,
      [DB_CONFIG.database]
    );
    const existingTables = new Set(existingRows.map((row) => row.TABLE_NAME));
    const missingTables = REQUIRED_TABLES.filter((table) => !existingTables.has(table));

    if (missingTables.length > 0) {
      const initSqlPath = path.join(__dirname, 'init.sql');
      const initSql = fs.readFileSync(initSqlPath, 'utf8');
      await bootstrapConn.query(initSql);
      console.log(`[DB] Initialized schema (${missingTables.length} table(s) created).`);
    } else {
      console.log(`[DB] Verified schema for database "${DB_CONFIG.database}".`);
    }
  } finally {
    await bootstrapConn.end();
  }
}

/**
 * Verifies connection pool health.
 */
async function testConnection() {
  const connection = await pool.getConnection();
  try {
    await connection.ping();
    return true;
  } finally {
    connection.release();
  }
}

module.exports = {
  pool,
  DB_CONFIG,
  initializeDatabase,
  testConnection,
};

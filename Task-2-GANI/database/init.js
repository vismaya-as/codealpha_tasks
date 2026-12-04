require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

(async () => {
  const dbName = (process.env.DB_NAME || 'gani').trim();
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) throw new Error('DB_NAME can contain only letters, numbers, and underscores.');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', multipleStatements: true
  });
  try {
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
      .replace('CREATE DATABASE IF NOT EXISTS gani', `CREATE DATABASE IF NOT EXISTS \`${dbName}\``)
      .replace('USE gani;', `USE \`${dbName}\`;`);
    await connection.query(schema);
    console.log(`GANI database "${dbName}" is ready.`);
  } finally { await connection.end(); }
})().catch(error => { console.error('Database setup failed:', error.message); process.exit(1); });

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('render.com') ? { rejectUnauthorized: false } : undefined
});

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS players (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      kingdom TEXT NOT NULL DEFAULT 'Sem reino',
      profession TEXT NOT NULL DEFAULT 'Aventureiro',
      balance BIGINT NOT NULL DEFAULT 100,
      total_earned BIGINT NOT NULL DEFAULT 0,
      last_work_at TIMESTAMPTZ
    )
  `);
}

async function getPlayer(user) {
  await pool.query(
    'INSERT INTO players (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = EXCLUDED.username',
    [user.id, user.username]
  );
  const { rows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [user.id]);
  return rows[0];
}

module.exports = { pool, initDatabase, getPlayer };

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

const shopItems = [
  { id: 'adaga_ferrugem', name: 'Adaga de Ferro', category: 'arma', slot: 'arma', description: 'Uma lâmina simples para aventureiros iniciantes.', price: 60, attack_bonus: 2, defense_bonus: 0, max_durability: 40, repair_cost_per_point: 1 },
  { id: 'espada_ferro', name: 'Espada de Ferro', category: 'arma', slot: 'arma', description: 'Uma espada confiável, feita por ferreiros experientes.', price: 140, attack_bonus: 5, defense_bonus: 0, max_durability: 80, repair_cost_per_point: 2 },
  { id: 'machado_batalha', name: 'Machado de Batalha', category: 'arma', slot: 'arma', description: 'Pesado e poderoso, exige força para ser manejado.', price: 180, attack_bonus: 7, defense_bonus: 0, max_durability: 90, repair_cost_per_point: 2 },
  { id: 'armadura_couro', name: 'Armadura de Couro', category: 'armadura', slot: 'armadura', description: 'Proteção leve, comum entre viajantes.', price: 75, attack_bonus: 0, defense_bonus: 2, max_durability: 55, repair_cost_per_point: 1 },
  { id: 'cota_malha', name: 'Cota de Malha', category: 'armadura', slot: 'armadura', description: 'Uma proteção resistente feita de anéis de metal.', price: 170, attack_bonus: 0, defense_bonus: 5, max_durability: 90, repair_cost_per_point: 2 },
  { id: 'pocao_cura', name: 'Poção de Cura', category: 'consumivel', slot: null, description: 'Um pequeno frasco para recuperar forças. (Uso em atualização futura.)', price: 35, attack_bonus: 0, defense_bonus: 0, max_durability: null, repair_cost_per_point: 0 },
  { id: 'kit_reparo', name: 'Kit de Reparos', category: 'ferramenta', slot: null, description: 'Ferramentas úteis para manutenção de equipamentos.', price: 45, attack_bonus: 0, defense_bonus: 0, max_durability: null, repair_cost_per_point: 0 },
  { id: 'vara_pesca', name: 'Vara de Pesca', category: 'ferramenta', slot: null, description: 'Uma vara simples para quem vive da pesca.', price: 30, attack_bonus: 0, defense_bonus: 0, max_durability: null, repair_cost_per_point: 0 }
];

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

  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_sessions (
      session_id UUID PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
      profession TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ
    )
  `);

  await pool.query('CREATE INDEX IF NOT EXISTS work_sessions_user_idx ON work_sessions(user_id)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      slot TEXT,
      description TEXT NOT NULL,
      price INTEGER NOT NULL CHECK (price >= 0),
      attack_bonus INTEGER NOT NULL DEFAULT 0,
      defense_bonus INTEGER NOT NULL DEFAULT 0,
      max_durability INTEGER,
      repair_cost_per_point INTEGER NOT NULL DEFAULT 0
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory (
      user_id TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES items(id),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
      durability INTEGER,
      PRIMARY KEY (user_id, item_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS equipment (
      user_id TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
      slot TEXT NOT NULL CHECK (slot IN ('arma', 'armadura')),
      item_id TEXT NOT NULL,
      PRIMARY KEY (user_id, slot),
      FOREIGN KEY (user_id, item_id) REFERENCES inventory(user_id, item_id) ON DELETE CASCADE
    )
  `);

  for (const item of shopItems) {
    await pool.query(`
      INSERT INTO items (id, name, category, slot, description, price, attack_bonus, defense_bonus, max_durability, repair_cost_per_point)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name, category = EXCLUDED.category, slot = EXCLUDED.slot,
        description = EXCLUDED.description, price = EXCLUDED.price,
        attack_bonus = EXCLUDED.attack_bonus, defense_bonus = EXCLUDED.defense_bonus,
        max_durability = EXCLUDED.max_durability, repair_cost_per_point = EXCLUDED.repair_cost_per_point
    `, [item.id, item.name, item.category, item.slot, item.description, item.price, item.attack_bonus, item.defense_bonus, item.max_durability, item.repair_cost_per_point]);
  }
}

async function getPlayer(user) {
  await pool.query(
    'INSERT INTO players (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = EXCLUDED.username',
    [user.id, user.username]
  );
  const { rows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [user.id]);
  return rows[0];
}

module.exports = { pool, initDatabase, getPlayer, shopItems };

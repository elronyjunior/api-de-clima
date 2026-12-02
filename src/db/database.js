// Camada de armazenamento: abre o SQLite, cria as tabelas e semeia os planos padrão.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('../config');

/**
 * Abre o banco. Se dbPath for ':memory:', usa banco em memória (útil em testes);
 * caso contrário garante que o diretório exista.
 */
function openDatabase() {
  if (config.dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(config.dbPath)), { recursive: true });
  }
  const conn = new Database(config.dbPath);
  conn.pragma('journal_mode = WAL');
  conn.pragma('foreign_keys = ON');
  return conn;
}

const db = openDatabase();

// Criação do esquema (idempotente)
db.exec(`
  CREATE TABLE IF NOT EXISTS plans (
    name TEXT PRIMARY KEY,
    per_minute INTEGER NOT NULL,
    per_month INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS consumers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free'
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    consumer_id INTEGER NOT NULL REFERENCES consumers(id) ON DELETE CASCADE,
    key_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_api_keys_consumer ON api_keys(consumer_id);

  CREATE TABLE IF NOT EXISTS usage_counters (
    consumer_id INTEGER NOT NULL REFERENCES consumers(id) ON DELETE CASCADE,
    window TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (consumer_id, window)
  );

  CREATE TABLE IF NOT EXISTS history_cache (
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    date TEXT NOT NULL,
    tmean REAL,
    tmin REAL,
    tmax REAL,
    precip REAL,
    wind REAL,
    source TEXT,
    PRIMARY KEY (lat, lon, date)
  );
`);

// Semeia os planos padrão sem sobrescrever limites já customizados
const seedPlan = db.prepare(
  'INSERT OR IGNORE INTO plans (name, per_minute, per_month) VALUES (?, ?, ?)'
);
for (const [name, limits] of Object.entries(config.plans)) {
  seedPlan.run(name, limits.perMinute, limits.perMonth);
}

module.exports = { db };

'use strict';

const crypto = require('crypto');
const dbModule = require('../db/database');
const { AppError } = require('../utils/errors');

// Aceita tanto `module.exports = db` quanto `module.exports = { db }`
const db = dbModule.db || dbModule;

const MAX_ACTIVE_KEYS = 5;
const VALIDATION_CACHE_TTL_MS = 30 * 1000; // cache de validação de no máximo 30s

// Cache em memória: key_hash -> { result, expiresAt }
const validationCache = new Map();

/** Calcula o hash SHA-256 (hex) da chave. */
function hashKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}

/** Limpa o cache de validação (usado ao revogar/rotacionar). */
function clearValidationCache() {
  validationCache.clear();
}

/**
 * Cria um consumidor.
 * @returns {{ id: number, name: string, plan: string }}
 */
function createConsumer(name, plan = 'free') {
  if (typeof name !== 'string' || !name.trim() || name.length > 100) {
    throw new AppError(400, 'PARAMETRO_INVALIDO', 'Nome do consumidor inválido');
  }
  if (typeof plan !== 'string' || !plan.trim()) {
    throw new AppError(400, 'PARAMETRO_INVALIDO', 'Plano inválido');
  }
  const info = db
    .prepare('INSERT INTO consumers (name, plan) VALUES (?, ?)')
    .run(name.trim(), plan.trim());
  return { id: Number(info.lastInsertRowid), name: name.trim(), plan: plan.trim() };
}

/** Insere uma nova chave para o consumidor (sem checar limite). */
function insertKey(consumerId) {
  const rawKey = 'wk_' + crypto.randomBytes(24).toString('hex');
  const prefix = rawKey.slice(0, 8);
  const info = db
    .prepare(
      `INSERT INTO api_keys (consumer_id, key_hash, prefix, status, expires_at, created_at)
       VALUES (?, ?, ?, 'active', NULL, ?)`
    )
    .run(consumerId, hashKey(rawKey), prefix, new Date().toISOString());
  return { keyId: Number(info.lastInsertRowid), key: rawKey, prefix };
}

/** Conta chaves ativas e não expiradas do consumidor. */
function countActiveKeys(consumerId) {
  const now = new Date().toISOString();
  return db
    .prepare(
      `SELECT COUNT(*) AS c FROM api_keys
       WHERE consumer_id = ? AND status = 'active'
         AND (expires_at IS NULL OR expires_at > ?)`
    )
    .get(consumerId, now).c;
}

/**
 * Gera uma chave. O texto da chave é retornado apenas nesta chamada.
 */
function generateKey(consumerId) {
  const consumer = db.prepare('SELECT id FROM consumers WHERE id = ?').get(consumerId);
  if (!consumer) {
    throw new AppError(404, 'CONSUMIDOR_NAO_ENCONTRADO', 'Consumidor não encontrado');
  }
  if (countActiveKeys(consumerId) >= MAX_ACTIVE_KEYS) {
    throw new AppError(
      409,
      'LIMITE_DE_CHAVES',
      `Máximo de ${MAX_ACTIVE_KEYS} chaves ativas por consumidor`
    );
  }
  return insertKey(consumerId);
}

/** Revoga uma chave. */
function revokeKey(keyId) {
  const info = db
    .prepare("UPDATE api_keys SET status = 'revoked' WHERE id = ? AND status = 'active'")
    .run(keyId);
  clearValidationCache();
  if (info.changes === 0) {
    const exists = db.prepare('SELECT id FROM api_keys WHERE id = ?').get(keyId);
    if (!exists) {
      throw new AppError(404, 'CHAVE_NAO_ENCONTRADA', 'Chave não encontrada');
    }
  }
  return { keyId: Number(keyId), status: 'revoked' };
}

/** Rotaciona: revoga a chave atual e emite uma nova para o mesmo consumidor. */
function rotateKey(keyId) {
  const row = db
    .prepare('SELECT id, consumer_id, status FROM api_keys WHERE id = ?')
    .get(keyId);
  if (!row) {
    throw new AppError(404, 'CHAVE_NAO_ENCONTRADA', 'Chave não encontrada');
  }
  if (row.status !== 'active') {
    throw new AppError(409, 'CHAVE_INATIVA', 'Somente chaves ativas podem ser rotacionadas');
  }
  const tx = db.transaction(() => {
    db.prepare("UPDATE api_keys SET status = 'revoked' WHERE id = ?").run(row.id);
    return insertKey(row.consumer_id);
  });
  const result = tx();
  clearValidationCache();
  return result;
}

/**
 * Valida a chave em texto.
 * @returns {{ consumerId: number, plan: string } | null}
 */
function validateKey(rawKey) {
  if (typeof rawKey !== 'string' || rawKey.length < 8 || rawKey.length > 200) {
    return null;
  }
  const hash = hashKey(rawKey);
  const nowMs = Date.now();

  const cached = validationCache.get(hash);
  if (cached && cached.expiresAt > nowMs) {
    return cached.result;
  }

  const row = db
    .prepare(
      `SELECT k.consumer_id AS consumerId, c.plan AS plan
       FROM api_keys k JOIN consumers c ON c.id = k.consumer_id
       WHERE k.key_hash = ? AND k.status = 'active'
         AND (k.expires_at IS NULL OR k.expires_at > ?)`
    )
    .get(hash, new Date(nowMs).toISOString());

  const result = row ? { consumerId: row.consumerId, plan: row.plan } : null;
  // Evita crescimento ilimitado do cache
  if (validationCache.size > 5000) validationCache.clear();
  validationCache.set(hash, { result, expiresAt: nowMs + VALIDATION_CACHE_TTL_MS });
  return result;
}

module.exports = {
  createConsumer,
  generateKey,
  rotateKey,
  revokeKey,
  validateKey,
};

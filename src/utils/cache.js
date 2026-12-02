// Cache em memória com TTL e suporte a dado desatualizado (stale).
const config = require('../config');

// Tempo máximo (em segundos) em que um dado expirado ainda pode ser servido como stale: 3h
const MAX_STALE_SECONDS = 3 * 60 * 60;

// Limite de entradas para evitar crescimento indefinido da memória
const MAX_ENTRIES = 5000;

// key -> { value, storedAt, ttlSeconds }
const store = new Map();

function nowMs() {
  return Date.now();
}

/**
 * Remove entradas cujo prazo máximo de stale já passou.
 */
function purgeExpired() {
  const now = nowMs();
  for (const [key, entry] of store) {
    const age = (now - entry.storedAt) / 1000;
    if (age > entry.ttlSeconds + MAX_STALE_SECONDS) store.delete(key);
  }
}

/**
 * Retorna o valor se ainda estiver dentro do TTL.
 * Resultado: { value, ageSeconds, stale: false } ou null se ausente/expirado.
 */
function get(key) {
  const entry = store.get(key);
  if (!entry) return null;
  const ageSeconds = Math.floor((nowMs() - entry.storedAt) / 1000);
  if (ageSeconds > entry.ttlSeconds) return null;
  return { value: entry.value, ageSeconds, stale: false };
}

/**
 * Retorna o valor mesmo expirado, até 3h após o armazenamento além do TTL.
 * Resultado: { value, ageSeconds, stale: true } ou null.
 */
function getStale(key) {
  const entry = store.get(key);
  if (!entry) return null;
  const ageSeconds = Math.floor((nowMs() - entry.storedAt) / 1000);
  if (ageSeconds > MAX_STALE_SECONDS) return null;
  return { value: entry.value, ageSeconds, stale: ageSeconds > entry.ttlSeconds };
}

/**
 * Armazena um valor com TTL em segundos.
 */
function set(key, value, ttlSeconds) {
  const ttl = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? ttlSeconds : config.cacheTtl.current;
  if (store.size >= MAX_ENTRIES && !store.has(key)) {
    purgeExpired();
    if (store.size >= MAX_ENTRIES) {
      // Remove a entrada mais antiga (primeira inserida)
      const oldest = store.keys().next().value;
      store.delete(oldest);
    }
  }
  store.set(key, { value, storedAt: nowMs(), ttlSeconds: ttl });
}

/**
 * Arredonda coordenadas à grade configurada, devolvendo string usada em chaves de cache.
 */
function roundCoord(lat, lon) {
  const d = config.gridDecimals;
  return `${Number(lat).toFixed(d)},${Number(lon).toFixed(d)}`;
}

/** Limpa todo o cache (útil em testes). */
function clear() {
  store.clear();
}

module.exports = { get, getStale, set, roundCoord, clear, MAX_STALE_SECONDS };

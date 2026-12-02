'use strict';

/**
 * Serviço de domínio do clima.
 * Valida entradas, usa cache com TTL (com fallback stale), consulta os
 * provedores, aplica unidades/idioma e persiste o histórico em history_cache.
 */

const config = require('../config');
const { AppError } = require('../utils/errors');
const cache = require('../utils/cache');
const { logger } = require('../utils/logger');
const { db } = require('../db/database');
const { fetchWithFallback } = require('../providers/providerClient');
const { validateUnits, validateLang, applyUnits, translateCondition } = require('../utils/units');

const MAX_HOURS = 48;
const MAX_HISTORY_DAYS = 30;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Valida e converte coordenadas. */
function validateCoords(lat, lon) {
  const la = Number(lat);
  const lo = Number(lon);
  if (lat === undefined || lat === null || lat === '' || !Number.isFinite(la) || la < -90 || la > 90) {
    throw new AppError(400, 'COORDENADAS_INVALIDAS', 'Latitude inválida. Use um valor entre -90 e 90');
  }
  if (lon === undefined || lon === null || lon === '' || !Number.isFinite(lo) || lo < -180 || lo > 180) {
    throw new AppError(400, 'COORDENADAS_INVALIDAS', 'Longitude inválida. Use um valor entre -180 e 180');
  }
  return { lat: la, lon: lo };
}

/** Adiciona descrição traduzida às condições. */
function addConditionText(data, lang) {
  if (Array.isArray(data)) return data.map((i) => addConditionText(i, lang));
  if (data && typeof data === 'object' && data.condition) {
    return { ...data, conditionText: translateCondition(data.condition, lang) };
  }
  return data;
}

/**
 * Obtém dados com cache; em falha dos provedores, usa dado stale se houver.
 * @returns {Promise<{ source: string, data: any, stale: boolean, ageSeconds: number }>}
 */
async function loadData(kind, lat, lon, ttl, correlationId) {
  const key = `${kind}:${cache.roundCoord(lat, lon)}`;
  const hit = cache.get(key);
  if (hit) {
    return { source: hit.value.source, data: hit.value.data, stale: false, ageSeconds: hit.ageSeconds };
  }
  try {
    const fresh = await fetchWithFallback(kind, lat, lon, correlationId);
    cache.set(key, fresh, ttl);
    return { source: fresh.source, data: fresh.data, stale: false, ageSeconds: 0 };
  } catch (err) {
    const old = cache.getStale(key);
    if (old) {
      logger.warn('Servindo dado desatualizado', { correlationId, kind });
      return { source: old.value.source, data: old.value.data, stale: true, ageSeconds: old.ageSeconds };
    }
    throw err;
  }
}

/** Monta a resposta final aplicando unidades e idioma. */
function buildResponse(base, extra, units, lang) {
  const converted = addConditionText(applyUnits(base.data, units), lang);
  return {
    data: {
      ...extra,
      source: base.source,
      stale: base.stale,
      units,
      lang,
      data: converted,
    },
    cacheAgeSeconds: base.ageSeconds,
  };
}

async function simple(kind, ttl, lat, lon, opts = {}) {
  const c = validateCoords(lat, lon);
  const units = validateUnits(opts.units);
  const lang = validateLang(opts.lang);
  const base = await loadData(kind, c.lat, c.lon, ttl, opts.correlationId);
  return { base, c, units, lang };
}

async function getCurrent(lat, lon, opts = {}) {
  const { base, c, units, lang } = await simple('current', config.cacheTtl.current, lat, lon, opts);
  return buildResponse(base, { lat: c.lat, lon: c.lon }, units, lang);
}

async function getHourly(lat, lon, hours, opts = {}) {
  let h = MAX_HOURS;
  if (hours !== undefined && hours !== null && hours !== '') {
    h = Number(hours);
    if (!Number.isInteger(h) || h < 1 || h > MAX_HOURS) {
      throw new AppError(400, 'HORAS_INVALIDAS', `Horas inválidas. Use um inteiro de 1 a ${MAX_HOURS}`);
    }
  }
  const { base, c, units, lang } = await simple('hourly', config.cacheTtl.forecast, lat, lon, opts);
  const sliced = { ...base, data: base.data.slice(0, h) };
  return buildResponse(sliced, { lat: c.lat, lon: c.lon }, units, lang);
}

async function getDaily(lat, lon, opts = {}) {
  const { base, c, units, lang } = await simple('daily', config.cacheTtl.forecast, lat, lon, opts);
  return buildResponse(base, { lat: c.lat, lon: c.lon }, units, lang);
}

async function getAlerts(lat, lon, opts = {}) {
  const c = validateCoords(lat, lon);
  const units = validateUnits(opts.units);
  const lang = validateLang(opts.lang);
  let base;
  try {
    base = await loadData('alerts', c.lat, c.lon, config.cacheTtl.alerts, opts.correlationId);
  } catch (err) {
    // Sem provedor de alertas disponível: lista vazia, marcada como desatualizada
    logger.warn('Alertas indisponíveis', { correlationId: opts.correlationId });
    base = { source: 'none', data: [], stale: true, ageSeconds: 0 };
  }
  return buildResponse(base, { lat: c.lat, lon: c.lon }, units, lang);
}

/** Persiste o histórico (upsert) em history_cache. */
function persistHistory(lat, lon, items, source) {
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO history_cache (lat, lon, date, tmean, tmin, tmax, precip, wind, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const tx = db.transaction((rows) => {
    for (const r of rows) {
      stmt.run(lat, lon, r.date, r.tempMean, r.tempMin, r.tempMax, r.precip, r.wind, source);
    }
  });
  tx(items);
}

async function getHistory(lat, lon, from, to, opts = {}) {
  const c = validateCoords(lat, lon);
  const units = validateUnits(opts.units);
  const lang = validateLang(opts.lang);

  const today = new Date().toISOString().slice(0, 10);
  const toStr = to || today;
  const fromD = from ? new Date(`${from}T00:00:00Z`) : null;
  const toD = new Date(`${toStr}T00:00:00Z`);
  if ((from && !DATE_RE.test(from)) || !DATE_RE.test(toStr) || (fromD && Number.isNaN(fromD.getTime())) || Number.isNaN(toD.getTime())) {
    throw new AppError(400, 'INTERVALO_INVALIDO', 'Datas inválidas. Use o formato YYYY-MM-DD');
  }
  const start = fromD || new Date(toD.getTime() - 29 * 86400000);
  if (start > toD) {
    throw new AppError(400, 'INTERVALO_INVALIDO', 'A data inicial deve ser anterior à final');
  }
  const days = Math.round((toD - start) / 86400000) + 1;
  if (days > MAX_HISTORY_DAYS) {
    throw new AppError(400, 'INTERVALO_INVALIDO', `O intervalo máximo é de ${MAX_HISTORY_DAYS} dias`);
  }
  const fromStr = start.toISOString().slice(0, 10);

  const base = await loadData('history', c.lat, c.lon, config.cacheTtl.forecast, opts.correlationId);
  const items = base.data.filter((d) => d.date >= fromStr && d.date <= toStr);

  try {
    persistHistory(Number(c.lat.toFixed(config.gridDecimals)), Number(c.lon.toFixed(config.gridDecimals)), base.data, base.source);
  } catch (err) {
    logger.error('Falha ao persistir histórico', { correlationId: opts.correlationId, error: err.message });
  }

  return buildResponse({ ...base, data: items }, { lat: c.lat, lon: c.lon, from: fromStr, to: toStr }, units, lang);
}

module.exports = { getCurrent, getHourly, getDaily, getAlerts, getHistory };

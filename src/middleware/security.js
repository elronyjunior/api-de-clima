'use strict';

const crypto = require('crypto');
const dbModule = require('../db/database');
const config = require('../config');
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');
const apiKeyService = require('../services/apiKeyService');

const db = dbModule.db || dbModule;

// Formato aceito para o X-Request-Id vindo do cliente (evita injeção em logs/cabeçalhos)
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/** Lê ou gera o X-Request-Id e o expõe em req.correlationId e na resposta. */
function correlationId(req, res, next) {
  const incoming = req.get('x-request-id');
  const id = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : crypto.randomUUID();
  req.correlationId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

/** Registra cada requisição ao final da resposta (sem query com segredos). */
function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    logger.info('requisição', {
      correlationId: req.correlationId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      consumerId: req.consumer ? req.consumer.consumerId : undefined,
    });
  });
  next();
}

/** Redireciona para HTTPS em produção quando atrás de proxy HTTP. */
function httpsOnly(req, res, next) {
  if (process.env.NODE_ENV === 'production') {
    const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
    if (proto !== 'https') {
      if (req.path === '/health') return next();
      const host = req.get('host');
      if (!host || !/^[A-Za-z0-9.:-]+$/.test(host)) {
        return next(new AppError(400, 'HOST_INVALIDO', 'Cabeçalho Host inválido'));
      }
      return res.redirect(308, `https://${host}${req.originalUrl}`);
    }
  }
  return next();
}

/** Extrai a chave de Authorization Bearer ou X-API-Key. */
function extractKey(req) {
  const auth = req.get('authorization');
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1].trim();
  }
  const header = req.get('x-api-key');
  return header ? header.trim() : null;
}

/** Autentica por chave de API; define req.consumer = { consumerId, plan }. */
function authenticate(req, res, next) {
  try {
    const raw = extractKey(req);
    if (!raw) {
      throw new AppError(401, 'CHAVE_AUSENTE', 'Chave de API não informada');
    }
    const consumer = apiKeyService.validateKey(raw);
    if (!consumer) {
      throw new AppError(401, 'CHAVE_INVALIDA', 'Chave de API inválida ou expirada');
    }
    req.consumer = consumer;
    next();
  } catch (err) {
    next(err);
  }
}

/** Obtém os limites do plano (tabela plans, com fallback na configuração). */
function getPlanLimits(plan) {
  const row = db.prepare('SELECT per_minute, per_month FROM plans WHERE name = ?').get(plan);
  if (row) return { perMinute: row.per_minute, perMonth: row.per_month };
  return config.plans[plan] || config.plans.free;
}

/** Limita requisições por minuto e por mês conforme o plano. */
function rateLimit(req, res, next) {
  try {
    if (!req.consumer) {
      throw new AppError(401, 'CHAVE_AUSENTE', 'Chave de API não informada');
    }
    const { consumerId, plan } = req.consumer;
    const limits = getPlanLimits(plan);
    const now = new Date();
    const iso = now.toISOString();
    const minuteWindow = 'm:' + iso.slice(0, 16);
    const monthWindow = 'M:' + iso.slice(0, 7);

    const upsert = db.prepare(
      `INSERT INTO usage_counters (consumer_id, window, count) VALUES (?, ?, 1)
       ON CONFLICT(consumer_id, window) DO UPDATE SET count = count + 1
       RETURNING count`
    );
    const tx = db.transaction(() => ({
      minute: upsert.get(consumerId, minuteWindow).count,
      month: upsert.get(consumerId, monthWindow).count,
    }));
    const used = tx();

    const secondsToMinute = 60 - now.getUTCSeconds();
    const nextMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const secondsToMonth = Math.max(1, Math.ceil((nextMonth - now.getTime()) / 1000));

    res.setHeader('X-RateLimit-Limit', String(limits.perMinute));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limits.perMinute - used.minute)));
    res.setHeader('X-RateLimit-Reset', String(Math.floor(now.getTime() / 1000) + secondsToMinute));
    res.setHeader('X-RateLimit-Month-Limit', String(limits.perMonth));
    res.setHeader('X-RateLimit-Month-Remaining', String(Math.max(0, limits.perMonth - used.month)));

    if (used.minute > limits.perMinute) {
      res.setHeader('Retry-After', String(secondsToMinute));
      throw new AppError(429, 'LIMITE_EXCEDIDO', 'Limite de requisições por minuto excedido', {
        limit: limits.perMinute,
        retryAfterSeconds: secondsToMinute,
      });
    }
    if (used.month > limits.perMonth) {
      res.setHeader('Retry-After', String(secondsToMonth));
      throw new AppError(429, 'COTA_MENSAL_EXCEDIDA', 'Cota mensal excedida', {
        limit: limits.perMonth,
        retryAfterSeconds: secondsToMonth,
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  correlationId,
  requestLogger,
  httpsOnly,
  authenticate,
  rateLimit,
};

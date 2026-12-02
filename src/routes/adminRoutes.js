'use strict';

const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const config = require('../config');
const dbModule = require('../db/database');
const apiKeyService = require('../services/apiKeyService');
const { AppError } = require('../utils/errors');

const db = dbModule.db || dbModule;
const router = express.Router();

/** Compara strings em tempo constante (evita ataques de temporização). */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Middleware: exige o token de administração (Bearer ou X-Admin-Token). */
function requireAdmin(req, res, next) {
  if (!config.adminToken) {
    return next(new AppError(503, 'ADMIN_DESABILITADO', 'Token de administração não configurado'));
  }
  const header = req.get('authorization') || '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const token = bearer || req.get('x-admin-token') || '';
  if (!token || !safeEqual(token, config.adminToken)) {
    return next(new AppError(401, 'ADMIN_NAO_AUTORIZADO', 'Token de administração inválido'));
  }
  return next();
}

/** Valida dados com um schema Zod, convertendo falhas em AppError 400. */
function parse(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError(
      400,
      'PARAMETRO_INVALIDO',
      'Parâmetros inválidos',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    );
  }
  return result.data;
}

const idSchema = z.object({ id: z.coerce.number().int().positive() });
const consumerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  plan: z.string().trim().min(1).max(50).default('free'),
});
const planNameSchema = z.object({ name: z.string().trim().min(1).max(50) });
const planLimitsSchema = z.object({
  perMinute: z.number().int().positive(),
  perMonth: z.number().int().positive(),
});

router.use(requireAdmin);

// Cria um consumidor
router.post('/consumers', (req, res, next) => {
  try {
    const body = parse(consumerSchema, req.body || {});
    const plan = db.prepare('SELECT name FROM plans WHERE name = ?').get(body.plan);
    if (!plan) {
      throw new AppError(400, 'PLANO_INVALIDO', `Plano inexistente: ${body.plan}`);
    }
    res.status(201).json(apiKeyService.createConsumer(body.name, body.plan));
  } catch (err) {
    next(err);
  }
});

// Gera uma chave (o texto aparece somente nesta resposta)
router.post('/consumers/:id/keys', (req, res, next) => {
  try {
    const { id } = parse(idSchema, req.params);
    res.status(201).json(apiKeyService.generateKey(id));
  } catch (err) {
    next(err);
  }
});

// Rotaciona uma chave
router.post('/keys/:id/rotate', (req, res, next) => {
  try {
    const { id } = parse(idSchema, req.params);
    res.status(201).json(apiKeyService.rotateKey(id));
  } catch (err) {
    next(err);
  }
});

// Revoga uma chave
router.delete('/keys/:id', (req, res, next) => {
  try {
    const { id } = parse(idSchema, req.params);
    res.json(apiKeyService.revokeKey(id));
  } catch (err) {
    next(err);
  }
});

// Cria ou atualiza os limites de um plano
router.put('/plans/:name', (req, res, next) => {
  try {
    const { name } = parse(planNameSchema, req.params);
    const limits = parse(planLimitsSchema, req.body || {});
    db.prepare(
      `INSERT INTO plans (name, per_minute, per_month) VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET per_minute = excluded.per_minute, per_month = excluded.per_month`
    ).run(name, limits.perMinute, limits.perMonth);
    res.json({ name, perMinute: limits.perMinute, perMonth: limits.perMonth });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

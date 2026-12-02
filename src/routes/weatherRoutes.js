'use strict';

/**
 * Rotas de clima (montadas em /v1).
 * Valida a query com Zod, define o cabeçalho Age e delega aos serviços.
 */

const express = require('express');
const { z } = require('zod');
const { AppError } = require('../utils/errors');
const weatherService = require('../services/weatherService');
const cepService = require('../services/cepService');

const router = express.Router();

// Schema base: valores chegam como string; a validação fina de faixas fica no serviço.
const baseSchema = z.object({
  lat: z.string().optional(),
  lon: z.string().optional(),
  units: z.string().optional(),
  lang: z.string().optional(),
  hours: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

/** Valida a query e converte falhas do Zod em AppError 400. */
function parseQuery(req) {
  const result = baseSchema.safeParse(req.query);
  if (!result.success) {
    throw new AppError(400, 'PARAMETROS_INVALIDOS', 'Parâmetros de consulta inválidos', result.error.issues.map((i) => ({
      field: i.path.join('.'),
      message: i.message,
    })));
  }
  return result.data;
}

/** Envia a resposta com o cabeçalho Age. */
function send(res, result) {
  res.set('Age', String(Math.max(0, Math.floor(result.cacheAgeSeconds || 0))));
  res.json(result.data);
}

/** Cria um handler assíncrono que repassa erros ao errorHandler. */
function wrap(fn) {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch(next);
  };
}

function opts(req, q) {
  return { units: q.units, lang: q.lang, correlationId: req.correlationId };
}

router.get('/current', wrap(async (req, res) => {
  const q = parseQuery(req);
  send(res, await weatherService.getCurrent(q.lat, q.lon, opts(req, q)));
}));

router.get('/forecast/hourly', wrap(async (req, res) => {
  const q = parseQuery(req);
  send(res, await weatherService.getHourly(q.lat, q.lon, q.hours, opts(req, q)));
}));

router.get('/forecast/daily', wrap(async (req, res) => {
  const q = parseQuery(req);
  send(res, await weatherService.getDaily(q.lat, q.lon, opts(req, q)));
}));

router.get('/alerts', wrap(async (req, res) => {
  const q = parseQuery(req);
  send(res, await weatherService.getAlerts(q.lat, q.lon, opts(req, q)));
}));

router.get('/history', wrap(async (req, res) => {
  const q = parseQuery(req);
  send(res, await weatherService.getHistory(q.lat, q.lon, q.from, q.to, opts(req, q)));
}));

router.get('/cep/:cep/weather', wrap(async (req, res) => {
  const q = parseQuery(req);
  const address = await cepService.lookupCep(req.params.cep, { correlationId: req.correlationId });
  const result = await weatherService.getCurrent(
    address.coordinates.lat,
    address.coordinates.lon,
    opts(req, q)
  );
  res.set('Age', String(Math.max(0, Math.floor(result.cacheAgeSeconds || 0))));
  res.json({
    cep: address.cep,
    bairro: address.bairro,
    cidade: address.cidade,
    uf: address.uf,
    coordinates: address.coordinates,
    weather: result.data,
  });
}));

module.exports = router;

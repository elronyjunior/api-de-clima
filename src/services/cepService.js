'use strict';

// Serviço de consulta de CEP: ViaCEP (endereço) + geocodificação Open-Meteo (coordenadas).
const config = require('../config');
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');

/**
 * Faz uma requisição GET JSON com timeout.
 * @param {string} url URL completa
 * @param {number} timeoutMs Tempo limite em milissegundos
 */
async function getJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Consulta geocodificação por nome de cidade/UF. Retorna null se não encontrar.
 */
async function geocode(cidade, uf, timeoutMs, correlationId) {
  try {
    const url = `${config.providers.primary.geocodingUrl}/search?name=${encodeURIComponent(
      cidade
    )}&count=10&language=pt&countryCode=BR`;
    const data = await getJson(url, timeoutMs);
    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length === 0) return null;
    // Prefere resultado cujo estado corresponda à UF (quando possível)
    const ufUp = String(uf || '').toUpperCase();
    const match =
      results.find((r) => String(r.admin1_code || '').toUpperCase() === ufUp) || results[0];
    if (!Number.isFinite(match.latitude) || !Number.isFinite(match.longitude)) return null;
    return { lat: match.latitude, lon: match.longitude, approximate: true };
  } catch (err) {
    logger.warn('Falha na geocodificação', { correlationId, error: err.message });
    return null;
  }
}

/**
 * Consulta um CEP e devolve endereço resumido e coordenadas aproximadas.
 * @param {string} cep CEP com ou sem hífen
 * @param {{correlationId?: string}} [opts]
 * @returns {Promise<{cep:string,bairro:string,cidade:string,uf:string,coordinates:{lat:number,lon:number,approximate:boolean}}>}
 */
async function lookupCep(cep, opts = {}) {
  const { correlationId } = opts;
  const digits = String(cep === undefined || cep === null ? '' : cep).replace(/\D/g, '');
  if (!/^\d{8}$/.test(digits) || /[^\d-]/.test(String(cep).trim())) {
    throw new AppError(400, 'CEP_INVALIDO', 'CEP deve conter exatamente 8 dígitos');
  }

  const timeoutMs = config.providers.primary.timeoutMs;
  let data;
  try {
    data = await getJson(`${config.viaCepUrl}/${digits}/json/`, timeoutMs);
  } catch (err) {
    logger.error('Falha ao consultar ViaCEP', { correlationId, error: err.message });
    // ViaCEP retorna 400 para formatos que considera inválidos
    if (/HTTP 400/.test(err.message)) {
      throw new AppError(400, 'CEP_INVALIDO', 'CEP inválido');
    }
    throw new AppError(502, 'CEP_INDISPONIVEL', 'Serviço de CEP indisponível no momento');
  }

  if (!data || data.erro) {
    throw new AppError(404, 'CEP_NAO_ENCONTRADO', 'CEP não encontrado');
  }

  const coords = await geocode(data.localidade, data.uf, timeoutMs, correlationId);
  if (!coords) {
    throw new AppError(404, 'COORDENADAS_NAO_ENCONTRADAS', 'Não foi possível obter coordenadas para o CEP', {
      cidade: data.localidade,
      uf: data.uf,
    });
  }

  return {
    cep: digits,
    bairro: data.bairro || '',
    cidade: data.localidade || '',
    uf: data.uf || '',
    coordinates: coords,
  };
}

module.exports = { lookupCep };

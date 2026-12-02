'use strict';

/**
 * Cliente de provedores meteorológicos.
 * Chama o provedor primário (Open-Meteo) e, em caso de falha ou timeout,
 * o secundário (OpenWeatherMap). Normaliza as respostas para um modelo único
 * (unidades métricas: °C, m/s, hPa, mm) e valida faixas físicas.
 */

const config = require('../config');
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');

const KINDS = ['current', 'hourly', 'daily', 'alerts', 'history'];

// Faixas físicas aceitas
const TEMP_MIN = -90;
const TEMP_MAX = 60;

/**
 * Busca JSON com timeout.
 */
async function httpGetJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Valida faixas físicas; lança erro se o dado for implausível.
 */
function checkRanges(item) {
  if (!item) return;
  for (const k of ['temp', 'tempMin', 'tempMax', 'feelsLike']) {
    if (item[k] !== null && item[k] !== undefined && (item[k] < TEMP_MIN || item[k] > TEMP_MAX)) {
      throw new Error(`Temperatura fora da faixa física (${k}=${item[k]})`);
    }
  }
  if (item.humidity !== null && item.humidity !== undefined && (item.humidity < 0 || item.humidity > 100)) {
    throw new Error(`Umidade fora da faixa física (${item.humidity})`);
  }
}

function validateAll(data) {
  if (Array.isArray(data)) data.forEach(checkRanges);
  else checkRanges(data);
}

/** Converte código WMO do Open-Meteo em condição textual padronizada. */
function wmoToCondition(code) {
  if (code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partly_cloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if (code >= 61 && code <= 67) return 'rain';
  if (code >= 71 && code <= 77) return 'snow';
  if (code >= 80 && code <= 82) return 'rain';
  if (code >= 85 && code <= 86) return 'snow';
  if (code >= 95) return 'thunderstorm';
  return 'unknown';
}

/** Converte id de condição do OpenWeatherMap em condição padronizada. */
function owmToCondition(id) {
  if (id >= 200 && id < 300) return 'thunderstorm';
  if (id >= 300 && id < 400) return 'drizzle';
  if (id >= 500 && id < 600) return 'rain';
  if (id >= 600 && id < 700) return 'snow';
  if (id >= 700 && id < 800) return 'fog';
  if (id === 800) return 'clear';
  if (id === 801 || id === 802) return 'partly_cloudy';
  if (id >= 803) return 'cloudy';
  return 'unknown';
}

function isoUtc(v) {
  if (typeof v === 'number') return new Date(v * 1000).toISOString();
  const s = String(v);
  return new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z').toISOString();
}

// ---------------- Open-Meteo ----------------

async function fetchPrimary(kind, lat, lon) {
  const p = config.providers.primary;
  const base = `latitude=${lat}&longitude=${lon}&timezone=UTC&wind_speed_unit=ms`;
  const keyPart = p.apiKey ? `&apikey=${encodeURIComponent(p.apiKey)}` : '';

  if (kind === 'alerts') {
    // Open-Meteo não oferece alertas oficiais
    throw new Error('Provedor primário não suporta alertas');
  }

  if (kind === 'current') {
    const url = `${p.baseUrl}/forecast?${base}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,pressure_msl${keyPart}`;
    const j = await httpGetJson(url, p.timeoutMs);
    const c = j.current;
    if (!c) throw new Error('Resposta sem dados atuais');
    return {
      time: isoUtc(c.time),
      temp: num(c.temperature_2m),
      feelsLike: num(c.apparent_temperature),
      humidity: num(c.relative_humidity_2m),
      pressure: num(c.pressure_msl),
      wind: num(c.wind_speed_10m),
      precip: num(c.precipitation),
      condition: wmoToCondition(c.weather_code),
    };
  }

  if (kind === 'hourly') {
    const url = `${p.baseUrl}/forecast?${base}&forecast_hours=48&hourly=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,pressure_msl${keyPart}`;
    const j = await httpGetJson(url, p.timeoutMs);
    const h = j.hourly;
    if (!h || !Array.isArray(h.time)) throw new Error('Resposta sem dados horários');
    return h.time.map((t, i) => ({
      time: isoUtc(t),
      temp: num(h.temperature_2m[i]),
      feelsLike: num(h.apparent_temperature[i]),
      humidity: num(h.relative_humidity_2m[i]),
      pressure: num(h.pressure_msl[i]),
      wind: num(h.wind_speed_10m[i]),
      precip: num(h.precipitation[i]),
      condition: wmoToCondition(h.weather_code[i]),
    }));
  }

  if (kind === 'daily') {
    const url = `${p.baseUrl}/forecast?${base}&forecast_days=7&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,weather_code${keyPart}`;
    const j = await httpGetJson(url, p.timeoutMs);
    const d = j.daily;
    if (!d || !Array.isArray(d.time)) throw new Error('Resposta sem dados diários');
    return d.time.map((t, i) => ({
      date: String(t).slice(0, 10),
      tempMax: num(d.temperature_2m_max[i]),
      tempMin: num(d.temperature_2m_min[i]),
      precip: num(d.precipitation_sum[i]),
      wind: num(d.wind_speed_10m_max[i]),
      condition: wmoToCondition(d.weather_code[i]),
    }));
  }

  // history: últimos 30 dias
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 29);
  const f = (d) => d.toISOString().slice(0, 10);
  const url = `${p.archiveUrl}/archive?${base}&start_date=${f(start)}&end_date=${f(end)}&daily=temperature_2m_mean,temperature_2m_min,temperature_2m_max,precipitation_sum,wind_speed_10m_max${keyPart}`;
  const j = await httpGetJson(url, p.timeoutMs);
  const d = j.daily;
  if (!d || !Array.isArray(d.time)) throw new Error('Resposta sem histórico');
  return d.time.map((t, i) => ({
    date: String(t).slice(0, 10),
    tempMean: num(d.temperature_2m_mean[i]),
    tempMin: num(d.temperature_2m_min[i]),
    tempMax: num(d.temperature_2m_max[i]),
    precip: num(d.precipitation_sum[i]),
    wind: num(d.wind_speed_10m_max[i]),
  }));
}

// ---------------- OpenWeatherMap ----------------

async function fetchSecondary(kind, lat, lon) {
  const p = config.providers.secondary;
  if (!p.apiKey) throw new Error('Chave do provedor secundário não configurada');

  if (kind === 'history') {
    throw new Error('Provedor secundário não suporta histórico de 30 dias');
  }

  const url = `${p.baseUrl}/onecall?lat=${lat}&lon=${lon}&units=metric&appid=${encodeURIComponent(p.apiKey)}`;
  const j = await httpGetJson(url, p.timeoutMs);

  if (kind === 'current') {
    const c = j.current;
    if (!c) throw new Error('Resposta sem dados atuais');
    return {
      time: isoUtc(c.dt),
      temp: num(c.temp),
      feelsLike: num(c.feels_like),
      humidity: num(c.humidity),
      pressure: num(c.pressure),
      wind: num(c.wind_speed),
      precip: num((c.rain && c.rain['1h']) || 0),
      condition: owmToCondition(c.weather && c.weather[0] && c.weather[0].id),
    };
  }

  if (kind === 'hourly') {
    if (!Array.isArray(j.hourly)) throw new Error('Resposta sem dados horários');
    return j.hourly.slice(0, 48).map((h) => ({
      time: isoUtc(h.dt),
      temp: num(h.temp),
      feelsLike: num(h.feels_like),
      humidity: num(h.humidity),
      pressure: num(h.pressure),
      wind: num(h.wind_speed),
      precip: num((h.rain && h.rain['1h']) || 0),
      condition: owmToCondition(h.weather && h.weather[0] && h.weather[0].id),
    }));
  }

  if (kind === 'daily') {
    if (!Array.isArray(j.daily)) throw new Error('Resposta sem dados diários');
    return j.daily.slice(0, 7).map((d) => ({
      date: isoUtc(d.dt).slice(0, 10),
      tempMax: num(d.temp && d.temp.max),
      tempMin: num(d.temp && d.temp.min),
      precip: num(d.rain || 0),
      wind: num(d.wind_speed),
      condition: owmToCondition(d.weather && d.weather[0] && d.weather[0].id),
    }));
  }

  // alerts
  return (Array.isArray(j.alerts) ? j.alerts : []).map((a) => ({
    event: String(a.event || ''),
    sender: String(a.sender_name || ''),
    start: isoUtc(a.start),
    end: isoUtc(a.end),
    description: String(a.description || ''),
    severity: 'unknown',
  }));
}

/**
 * Busca dados com fallback entre provedores.
 * @returns {Promise<{ source: string, data: any }>}
 */
async function fetchWithFallback(kind, lat, lon, correlationId) {
  if (!KINDS.includes(kind)) {
    throw new AppError(400, 'TIPO_INVALIDO', `Tipo inválido. Valores válidos: ${KINDS.join(', ')}`);
  }

  const attempts = [
    { name: config.providers.primary.name, fn: fetchPrimary },
    { name: config.providers.secondary.name, fn: fetchSecondary },
  ];

  for (const attempt of attempts) {
    try {
      const data = await attempt.fn(kind, lat, lon);
      validateAll(data);
      return { source: attempt.name, data };
    } catch (err) {
      const reason = err && err.name === 'AbortError' ? 'timeout' : err && err.message;
      logger.error('Falha no provedor meteorológico', {
        correlationId,
        provider: attempt.name,
        kind,
        reason,
      });
    }
  }

  throw new AppError(502, 'PROVEDORES_INDISPONIVEIS', 'Nenhum provedor meteorológico disponível no momento');
}

module.exports = { fetchWithFallback };

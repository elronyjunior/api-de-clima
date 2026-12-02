const { AppError } = require('./errors');

// Sistemas de unidades suportados e idiomas suportados
const VALID_UNITS = ['metric', 'imperial'];
const VALID_LANGS = ['pt-BR', 'en', 'es'];

// Tabela de traduções de condições meteorológicas (chave = código normalizado)
const CONDITIONS = {
  clear: { 'pt-BR': 'Céu limpo', en: 'Clear sky', es: 'Cielo despejado' },
  partly_cloudy: { 'pt-BR': 'Parcialmente nublado', en: 'Partly cloudy', es: 'Parcialmente nublado' },
  cloudy: { 'pt-BR': 'Nublado', en: 'Cloudy', es: 'Nublado' },
  fog: { 'pt-BR': 'Neblina', en: 'Fog', es: 'Niebla' },
  drizzle: { 'pt-BR': 'Garoa', en: 'Drizzle', es: 'Llovizna' },
  rain: { 'pt-BR': 'Chuva', en: 'Rain', es: 'Lluvia' },
  snow: { 'pt-BR': 'Neve', en: 'Snow', es: 'Nieve' },
  thunderstorm: { 'pt-BR': 'Tempestade', en: 'Thunderstorm', es: 'Tormenta' },
  unknown: { 'pt-BR': 'Desconhecido', en: 'Unknown', es: 'Desconocido' },
};

/** Valida o sistema de unidades; retorna o valor (padrão metric). */
function validateUnits(units) {
  if (units === undefined || units === null || units === '') return 'metric';
  if (!VALID_UNITS.includes(units)) {
    throw new AppError(400, 'UNIDADE_INVALIDA', `Unidade inválida. Valores válidos: ${VALID_UNITS.join(', ')}`, {
      valid: VALID_UNITS,
    });
  }
  return units;
}

/** Valida o idioma; retorna o valor (padrão pt-BR). */
function validateLang(lang) {
  if (lang === undefined || lang === null || lang === '') return 'pt-BR';
  if (!VALID_LANGS.includes(lang)) {
    throw new AppError(400, 'IDIOMA_INVALIDO', `Idioma inválido. Valores válidos: ${VALID_LANGS.join(', ')}`, {
      valid: VALID_LANGS,
    });
  }
  return lang;
}

const round = (n, d = 1) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Celsius -> Fahrenheit (se imperial). */
function convertTemperature(c, units) {
  if (!isNum(c)) return c;
  return units === 'imperial' ? round(c * 9 / 5 + 32) : c;
}

/** km/h -> mph (se imperial). */
function convertSpeed(kmh, units) {
  if (!isNum(kmh)) return kmh;
  return units === 'imperial' ? round(kmh * 0.621371) : kmh;
}

/** hPa -> inHg (se imperial). */
function convertPressure(hpa, units) {
  if (!isNum(hpa)) return hpa;
  return units === 'imperial' ? round(hpa * 0.02953, 2) : hpa;
}

/** mm -> polegadas (se imperial). */
function convertPrecip(mm, units) {
  if (!isNum(mm)) return mm;
  return units === 'imperial' ? round(mm / 25.4, 2) : mm;
}

const TEMP_FIELDS = ['temperature', 'feelsLike', 'tmean', 'tmin', 'tmax', 'dewPoint'];
const SPEED_FIELDS = ['windSpeed', 'wind', 'windGust'];
const PRESSURE_FIELDS = ['pressure'];
const PRECIP_FIELDS = ['precipitation', 'precip'];

/** Aplica conversão recursivamente (objetos e arrays) sem alterar o original. */
function applyUnits(weatherObj, units) {
  if (Array.isArray(weatherObj)) return weatherObj.map((i) => applyUnits(i, units));
  if (!weatherObj || typeof weatherObj !== 'object') return weatherObj;
  const out = {};
  for (const [k, v] of Object.entries(weatherObj)) {
    if (TEMP_FIELDS.includes(k)) out[k] = convertTemperature(v, units);
    else if (SPEED_FIELDS.includes(k)) out[k] = convertSpeed(v, units);
    else if (PRESSURE_FIELDS.includes(k)) out[k] = convertPressure(v, units);
    else if (PRECIP_FIELDS.includes(k)) out[k] = convertPrecip(v, units);
    else if (v && typeof v === 'object') out[k] = applyUnits(v, units);
    else out[k] = v;
  }
  return out;
}

/** Traduz um código de condição para o idioma pedido. */
function translateCondition(code, lang) {
  const entry = CONDITIONS[code] || CONDITIONS.unknown;
  return entry[lang] || entry.en;
}

module.exports = {
  VALID_UNITS,
  VALID_LANGS,
  CONDITIONS,
  validateUnits,
  validateLang,
  convertTemperature,
  convertSpeed,
  convertPressure,
  convertPrecip,
  applyUnits,
  translateCondition,
};

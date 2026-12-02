// Configuração central da aplicação, lida de variáveis de ambiente (via dotenv).
require('dotenv').config();

/**
 * Converte uma variável de ambiente em inteiro positivo,
 * usando o valor padrão se estiver ausente ou inválida.
 */
function intEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const timeoutMs = intEnv('PROVIDER_TIMEOUT_MS', 5000);

const config = {
  env: process.env.NODE_ENV || 'development',
  port: intEnv('PORT', 3000),
  dbPath: process.env.DB_PATH || './data/weather.db',

  // Provedores meteorológicos: primário (Open-Meteo) e secundário (OpenWeatherMap)
  providers: {
    primary: {
      name: 'open-meteo',
      baseUrl: process.env.PRIMARY_PROVIDER_URL || 'https://api.open-meteo.com/v1',
      geocodingUrl: process.env.GEOCODING_URL || 'https://geocoding-api.open-meteo.com/v1',
      archiveUrl: process.env.ARCHIVE_URL || 'https://archive-api.open-meteo.com/v1',
      apiKey: process.env.PRIMARY_PROVIDER_KEY || '',
      timeoutMs,
    },
    secondary: {
      name: 'openweathermap',
      baseUrl: process.env.SECONDARY_PROVIDER_URL || 'https://api.openweathermap.org/data/3.0',
      apiKey: process.env.SECONDARY_PROVIDER_KEY || '',
      timeoutMs,
    },
  },

  // TTL do cache em segundos
  cacheTtl: {
    current: 600,
    forecast: 1800,
    alerts: 300,
  },

  // Casas decimais para arredondar coordenadas na chave de cache
  gridDecimals: intEnv('GRID_DECIMALS', 2),

  // Planos padrão (limites por minuto e por mês)
  plans: {
    free: { perMinute: 60, perMonth: 10000 },
    pro: { perMinute: 600, perMonth: 500000 },
    enterprise: { perMinute: 3000, perMonth: 5000000 },
  },

  // Token de administração (nunca fixo no código)
  adminToken: process.env.ADMIN_TOKEN || '',

  // Serviço de CEP
  viaCepUrl: process.env.VIACEP_URL || 'https://viacep.com.br/ws',
};

module.exports = config;

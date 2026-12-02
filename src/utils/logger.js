'use strict';

/**
 * Logger estruturado em JSON.
 * Cada linha emitida é um objeto JSON com timestamp ISO 8601 UTC, nível,
 * mensagem e metadados. Campos sensíveis são redigidos recursivamente.
 */

// Nomes de campos sensíveis (comparação sem diferenciar maiúsculas e sem separadores)
const SENSITIVE_KEYS = new Set([
  'apikey',
  'xapikey',
  'authorization',
  'password',
  'token',
  'admintoken',
  'keyhash',
  'rawkey',
  'secret',
]);

const REDACTED = '[REDACTED]';
const MAX_DEPTH = 6;

function normalizeKey(key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Remove segredos de um valor qualquer, sem alterar o original.
 */
function redact(value, depth = 0, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);

  if (value instanceof Error) {
    // Não inclui stack para evitar vazamento de informações internas
    return { name: value.name, message: value.message, code: value.code };
  }

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1, seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE_KEYS.has(normalizeKey(k)) ? REDACTED : redact(v, depth + 1, seen);
  }
  return out;
}

/**
 * Escreve uma linha de log. Erros e avisos vão para stderr.
 */
function write(level, message, meta) {
  const extra = meta && typeof meta === 'object' ? redact(meta) : {};
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: String(message),
    ...extra,
  };

  // Garante que correlationId apareça mesmo se enviado como meta.correlationId
  if (meta && meta.correlationId !== undefined) {
    entry.correlationId = meta.correlationId;
  }

  let line;
  try {
    line = JSON.stringify(entry);
  } catch (e) {
    line = JSON.stringify({
      timestamp: entry.timestamp,
      level,
      message: entry.message,
      logError: 'falha ao serializar metadados',
    });
  }

  // Silencia logs durante testes, a menos que LOG_IN_TEST esteja definido
  if (process.env.NODE_ENV === 'test' && !process.env.LOG_IN_TEST) return;

  if (level === 'info') process.stdout.write(line + '\n');
  else process.stderr.write(line + '\n');
}

const logger = {
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
  redact,
};

module.exports = logger;
module.exports.logger = logger;

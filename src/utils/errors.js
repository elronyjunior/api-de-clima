'use strict';

/**
 * Erro de aplicação padronizado.
 * Gera respostas JSON no formato { error: { code, message, details } }.
 */
class AppError extends Error {
  /**
   * @param {number} status Código HTTP
   * @param {string} code Código interno do erro (ex.: CHAVE_INVALIDA)
   * @param {string} message Mensagem legível
   * @param {*} [details] Detalhes adicionais (opcional)
   */
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    Error.captureStackTrace?.(this, AppError);
  }
}

/**
 * Handler de rota não encontrada (404).
 */
function notFoundHandler(req, res, next) {
  next(new AppError(404, 'ROTA_NAO_ENCONTRADA', 'Rota não encontrada', {
    method: req.method,
    path: req.path,
  }));
}

/**
 * Handler global de erros. Nunca expõe a stack ao cliente.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = 500;
  let code = 'ERRO_INTERNO';
  let message = 'Erro interno do servidor';
  let details = null;

  if (err instanceof AppError) {
    status = err.status;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err && err.type === 'entity.parse.failed') {
    // JSON malformado no corpo da requisição
    status = 400;
    code = 'JSON_INVALIDO';
    message = 'Corpo da requisição não é um JSON válido';
  } else if (err && err.type === 'entity.too.large') {
    status = 413;
    code = 'CORPO_MUITO_GRANDE';
    message = 'Corpo da requisição excede o limite permitido';
  }

  if (status >= 500) {
    // Log apenas do necessário (sem vazar para o cliente)
    try {
      const { logger } = require('./logger');
      logger.error('Erro não tratado', {
        correlationId: req && req.correlationId,
        code,
        error: err && err.message,
        stack: err && err.stack,
      });
    } catch (_) {
      // logger indisponível: ignora
    }
  }

  if (res.headersSent) {
    return next(err);
  }

  return res.status(status).json({ error: { code, message, details } });
}

module.exports = { AppError, errorHandler, notFoundHandler };

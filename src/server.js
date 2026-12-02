'use strict';

// Ponto de entrada: sobe o servidor HTTP e trata o desligamento gracioso.
const config = require('./config');
const logger = require('./utils/logger');
const appModule = require('./app');
const { db } = require('./db/database');

// Aceita tanto `module.exports = app` quanto `module.exports = { app }`
const app = typeof appModule === 'function' ? appModule : appModule.app;

if (config.env === 'production' && !config.adminToken) {
  logger.warn('ADMIN_TOKEN não definido: rotas /admin ficarão indisponíveis');
}

const server = app.listen(config.port, () => {
  logger.info('Servidor iniciado', { port: config.port, env: config.env });
});

let shuttingDown = false;

/**
 * Encerra o servidor de forma graciosa: para de aceitar conexões,
 * aguarda as requisições em andamento e fecha o banco.
 */
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Sinal recebido, encerrando', { signal });

  // Força a saída se o encerramento demorar demais
  const forceTimer = setTimeout(() => {
    logger.error('Encerramento forçado por timeout');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  server.close((err) => {
    if (err) logger.error('Erro ao fechar o servidor', { error: err });
    try {
      if (db && typeof db.close === 'function') db.close();
    } catch (e) {
      logger.error('Erro ao fechar o banco', { error: e });
    }
    logger.info('Servidor encerrado');
    process.exit(err ? 1 : 0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error('Promessa rejeitada sem tratamento', { error: reason });
});

process.on('uncaughtException', (err) => {
  logger.error('Exceção não capturada', { error: err });
  shutdown('uncaughtException');
});

module.exports = server;

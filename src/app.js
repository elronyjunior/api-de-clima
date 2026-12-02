'use strict';

/**
 * Aplicação Express da API de clima.
 * Monta middlewares de segurança, rotas públicas (/health), rotas de clima
 * autenticadas (/v1), rotas administrativas (/admin) e tratamento de erros.
 */

const express = require('express');
const helmet = require('helmet');
const security = require('./middleware/security');
const weatherRoutes = require('./routes/weatherRoutes');
const adminRoutes = require('./routes/adminRoutes');
const { notFoundHandler, errorHandler } = require('./utils/errors');

const app = express();

// Atrás de proxy (TLS terminado fora): confia no primeiro salto para x-forwarded-*
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet());
app.use(express.json({ limit: '100kb' }));
app.use(security.correlationId);
app.use(security.requestLogger);
app.use(security.httpsOnly);

// Verificação de saúde, sem autenticação
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// API de clima: exige chave de API e aplica limite de taxa
app.use('/v1', security.authenticate, security.rateLimit, weatherRoutes);

// Administração (protegida por token próprio dentro do router)
app.use('/admin', adminRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;

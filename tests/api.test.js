const path = require('path');

// Variáveis de ambiente devem ser definidas ANTES de carregar o app
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.ADMIN_TOKEN = 'admin-token-de-teste';

// Provedor meteorológico mockado: nenhuma chamada de rede real nos testes
jest.mock('../src/providers/providerClient', () => ({
  fetchWithFallback: jest.fn(),
}));

const request = require('supertest');
const providerClient = require('../src/providers/providerClient');
const app = require('../src/app');

const ADMIN = { Authorization: `Bearer ${process.env.ADMIN_TOKEN}` };

/** Cria um consumidor no plano indicado e devolve a chave em texto. */
async function criarChave(plan = 'free', name = 'Consumidor de teste') {
  const c = await request(app).post('/admin/consumers').set(ADMIN).send({ name, plan });
  expect(c.status).toBe(201);
  const k = await request(app).post(`/admin/consumers/${c.body.id}/keys`).set(ADMIN);
  expect(k.status).toBe(201);
  expect(typeof k.body.key).toBe('string');
  return k.body.key;
}

beforeEach(() => {
  providerClient.fetchWithFallback.mockReset();
  providerClient.fetchWithFallback.mockImplementation(async () => ({
    time: '2024-01-01T12:00:00.000Z',
    temp: 20,
    feelsLike: 20,
    humidity: 50,
    pressure: 1013,
    wind: 5,
    precip: 0,
    condition: 'clear',
    source: 'open-meteo',
  }));
});

describe('API de clima', () => {
  test('GET /health responde sem autenticação', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });

  test('retorna 401 CHAVE_AUSENTE sem chave de API', async () => {
    const res = await request(app).get('/v1/current?lat=-23.55&lon=-46.63');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('CHAVE_AUSENTE');
  });

  test('retorna 401 CHAVE_INVALIDA com chave desconhecida', async () => {
    const res = await request(app)
      .get('/v1/current?lat=-23.55&lon=-46.63')
      .set('X-API-Key', 'wk_chave-que-nao-existe');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('CHAVE_INVALIDA');
  });

  test('retorna 400 para coordenadas inválidas', async () => {
    const key = await criarChave();
    const res = await request(app).get('/v1/current?lat=999&lon=-46.63').set('X-API-Key', key);
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
    expect(res.body.error.code).toBeDefined();
    expect(res.body.error.message).toBeDefined();
  });

  test('inclui cabeçalhos X-RateLimit-* nas respostas autenticadas', async () => {
    const key = await criarChave();
    const res = await request(app)
      .get('/v1/current?lat=-23.55&lon=-46.63')
      .set('Authorization', `Bearer ${key}`);
    expect(res.status).toBe(200);
    expect(res.headers['x-ratelimit-limit']).toBeDefined();
    expect(res.headers['x-ratelimit-remaining']).toBeDefined();
    expect(res.headers['x-ratelimit-reset']).toBeDefined();
    expect(res.headers['x-request-id']).toBeDefined();
  });

  test('retorna 429 com Retry-After após exceder o limite do plano', async () => {
    const plano = await request(app)
      .put('/admin/plans/minusculo')
      .set(ADMIN)
      .send({ perMinute: 2, perMonth: 1000 });
    expect(plano.status).toBe(200);

    const key = await criarChave('minusculo', 'Consumidor limitado');
    const chamar = () =>
      request(app).get('/v1/current?lat=-22.90&lon=-43.17').set('X-API-Key', key);

    expect((await chamar()).status).toBe(200);
    expect((await chamar()).status).toBe(200);
    const bloqueada = await chamar();
    expect(bloqueada.status).toBe(429);
    expect(bloqueada.headers['retry-after']).toBeDefined();
    expect(bloqueada.body.error.code).toBe('LIMITE_EXCEDIDO');
  });

  test('converte temperatura para unidades imperiais (20 °C = 68 °F)', async () => {
    const key = await criarChave();
    const res = await request(app)
      .get('/v1/current?lat=-30.03&lon=-51.22&units=imperial')
      .set('X-API-Key', key);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toMatch(/\b68(\.0+)?\b/);
    expect(JSON.stringify(res.body)).toMatch(/imperial/);
  });
});

// Garante o uso de `path` apenas para documentar a origem do banco em memória
void path;

# Api de clima

API REST em Node.js que devolve clima atual, previsões, alertas e histórico a partir de coordenadas geográficas. Também aceita um **CEP** e devolve o **bairro** junto com o clima atual. O CEP é consultado no ViaCEP e convertido em coordenadas pela geocodificação do Open-Meteo.

## Funcionalidades

- Clima atual por latitude e longitude.
- Previsão horária (até 48 h) e diária (7 dias).
- Alertas meteorológicos severos por localização.
- Histórico dos últimos 30 dias.
- Seleção de unidades (`units`) e idioma (`lang`: pt-BR, en, es).
- Autenticação por chave de API (guardada apenas como hash SHA-256).
- Limite de taxa por minuto e por mês, conforme o plano.
- Provedor primário Open-Meteo e secundário OpenWeatherMap. O secundário entra em caso de falha ou timeout.
- Cache em memória com TTL e uso de dado desatualizado (`stale: true`) quando os provedores falham.
- Logs estruturados em JSON, com correlação por `X-Request-Id` e redação de campos sensíveis.
- Erros padronizados: `{ "error": { "code", "message", "details" } }`.

## Stack

Node.js 20, Express 4, better-sqlite3 (SQLite), Zod, dotenv, helmet, Jest e Supertest.

## Estrutura de pastas

```
src/
  app.js                  # app Express
  server.js               # ponto de entrada
  config.js               # configuração via variáveis de ambiente
  db/database.js          # SQLite e criação das tabelas
  middleware/security.js  # correlação, log, HTTPS, autenticação e rate limit
  providers/providerClient.js  # provedores com fallback e normalização
  routes/weatherRoutes.js # rotas /v1
  routes/adminRoutes.js   # rotas /admin
  services/               # apiKeyService, weatherService, cepService
  utils/                  # cache, errors, logger, units
tests/api.test.js
```

## Instalação

```bash
npm install
cp .env.example .env
```

## Configuração (.env)

| Variável | Descrição |
|---|---|
| `PORT` | Porta HTTP do servidor |
| `DB_PATH` | Caminho do arquivo SQLite (padrão `./data/weather.db`) |
| `ADMIN_TOKEN` | Token das rotas `/admin`. Sem ele, o admin fica desabilitado (503) |
| `PRIMARY_PROVIDER_KEY` | Chave do provedor primário (opcional no Open-Meteo) |
| `SECONDARY_PROVIDER_KEY` | Chave do OpenWeatherMap |
| `PROVIDER_TIMEOUT_MS` | Timeout das chamadas aos provedores |
| `NODE_ENV` | `development`, `test` ou `production` |

Nunca versione o arquivo `.env`.

## Execução

```bash
npm start        # produção
npm run dev      # desenvolvimento
npm test         # testes (Jest + Supertest)
```

## Criar consumidor e chave via /admin

As rotas `/admin` exigem `Authorization: Bearer <ADMIN_TOKEN>` ou o cabeçalho `X-Admin-Token`.

```bash
# 1. Criar consumidor (plano: free, pro ou enterprise)
curl -X POST http://localhost:3000/admin/consumers \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Meu app","plan":"free"}'

# 2. Gerar chave (o texto da chave só aparece nesta resposta; máximo de 5 ativas)
curl -X POST http://localhost:3000/admin/consumers/1/keys \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

Outras rotas de admin:

- `POST /admin/keys/:id/rotate` rotaciona uma chave.
- `DELETE /admin/keys/:id` revoga uma chave.
- `PUT /admin/plans/:name` define os limites do plano, com o corpo `{"perMinute":60,"perMonth":10000}`.

## Endpoints

`GET /health` não exige autenticação. Todas as rotas `/v1` exigem a chave em `Authorization: Bearer <chave>` ou em `X-API-Key: <chave>`.

| Rota | Descrição |
|---|---|
| `GET /v1/current?lat=&lon=` | Clima atual |
| `GET /v1/forecast/hourly?lat=&lon=&hours=48` | Previsão horária |
| `GET /v1/forecast/daily?lat=&lon=` | Previsão de 7 dias |
| `GET /v1/alerts?lat=&lon=` | Alertas severos |
| `GET /v1/history?lat=&lon=&from=&to=` | Histórico (até 30 dias) |
| `GET /v1/cep/:cep/weather` | Bairro e clima atual a partir do CEP |

Parâmetros opcionais: `units` e `lang`.

Exemplos:

```bash
curl -H "X-API-Key: SUA_CHAVE" \
  "http://localhost:3000/v1/current?lat=-23.55&lon=-46.63&units=imperial&lang=pt-BR"

curl -H "X-API-Key: SUA_CHAVE" \
  "http://localhost:3000/v1/cep/01310100/weather?lang=pt-BR"
```

A resposta do CEP tem este formato:

```json
{
  "cep": "...",
  "bairro": "...",
  "cidade": "...",
  "uf": "SP",
  "coordinates": { "lat": 0, "lon": 0 },
  "weather": {}
}
```

Os dados de clima incluem `source`, `stale`, `units` e `lang`. As datas ficam em ISO 8601 UTC.

## Cabeçalhos

- `X-Request-Id`: lido da requisição ou gerado, para correlação nos logs.
- `X-RateLimit-*`: informam o limite e o consumo da janela atual.
- `Retry-After`: enviado junto com o erro 429.
- `Age`: idade, em segundos, do dado servido pelo cache.

## TLS e produção

- Com `NODE_ENV=production`, requisições com `x-forwarded-proto` diferente de `https` são redirecionadas. Termine o TLS em um proxy reverso ou balanceador, como Nginx ou um load balancer de nuvem.
- Defina um `ADMIN_TOKEN` forte e mantenha as chaves dos provedores só em variáveis de ambiente.
- Faça backup do arquivo SQLite e coloque `DB_PATH` em um volume persistente.
- O cache e o rate limit em memória valem por instância. Para várias réplicas, avalie um armazenamento compartilhado.

## Nota sobre geração por IA

Este projeto foi gerado por IA (Fábrica de Software) a partir dos requisitos. Revise o código, a segurança e os testes antes de colocá-lo em produção.

# Gateway de Inteligência Cadastral — API NestJS

Protótipo do TCC de Vinícius von Glehn Severo (IESB), conforme o plano
de trabalho "Arquitetura Modular para Consulta, Persistência em Grafo
e Scoring".

## Stack

- **NestJS 10** (orquestração e DI)
- **Neo4j 5.x** (persistência em grafo, driver oficial `neo4j-driver`)
- **TypeScript 5**
- **@nestjs/schedule** (job de TTL)
- **@nestjs/axios** (HTTP para conectores externos)

## Estrutura

```
src/
├── main.ts
├── app.module.ts
│
├── neo4j/                     Driver compartilhado (global)
│   ├── neo4j.module.ts
│   ├── neo4j.service.ts       read() / write() / runRaw()
│   └── neo4j.constants.ts
│
├── graph/                     Camada de domínio sobre o grafo
│   ├── schema.service.ts      DDL idempotente no bootstrap
│   ├── persistence.service.ts MERGE de todas as entidades + TTL
│   ├── ttl-expiry.service.ts  @Cron de expiração
│   ├── graph.module.ts
│   └── dto/                   Tipos unificados (source-agnostic)
│
├── connectors/                Conectores plugáveis (Strategy)
│   ├── connector.interface.ts
│   ├── base.connector.ts
│   ├── connector.registry.ts  Habilitação dinâmica via env
│   ├── ttl.config.ts          TTL granular por (label, source)
│   ├── connectors.module.ts
│   └── implementations/
│       ├── portal-transparencia.connector.ts   (CEIS real)
│       └── receita-federal.connector.ts        (stub p/ Etapa 3)
│
├── orchestrator/              Mediador entre conectores e grafo
│   └── orchestrator.service.ts
│
├── scoring/                   Motor de scoring relacional
│   └── scoring.service.ts
│
└── api/                       HTTP / REST
    ├── consulta.controller.ts
    └── dto/
```

## Setup

```bash
npm install
cp .env.example .env
# edite .env com a senha do Neo4j e (opcional) a chave do Portal da Transparência
npm run start:dev
```

A aplicação:

1. Conecta no Neo4j (`verifyConnectivity` no boot).
2. Aplica as constraints e índices via `SchemaService` (`onApplicationBootstrap`).
3. Inicia o job de TTL (executa de hora em hora).
4. Sobe o servidor HTTP na porta `PORT` (default 3000).

## Endpoints

### Listar conectores disponíveis

```bash
curl http://localhost:3000/api/v1/connectors
```

### Disparar consulta consolidada

```bash
curl -X POST http://localhost:3000/api/v1/consultas \
  -H 'Content-Type: application/json' \
  -d '{"cnpj": "11.111.111/0001-11"}'
```

Resposta esperada:

```json
{
  "cnpj": "11111111000111",
  "fontesConsultadas": ["PORTAL_TRANSPARENCIA", "RECEITA_FEDERAL"],
  "totaisPersistidos": { "PORTAL_TRANSPARENCIA": 0, "RECEITA_FEDERAL": 1 },
  "scoreRelacional": 0.0625,
  "evidencias": [{ "sancao": "CEIS-...", "distancia": 4 }]
}
```

### Forçar a varredura de TTL

```bash
curl -X POST http://localhost:3000/api/v1/admin/ttl-expiry
```

## Como os módulos se conectam à arquitetura do TCC

| Componente do plano de trabalho           | Implementação                              |
|-------------------------------------------|--------------------------------------------|
| Núcleo do gateway (orquestrador)          | `OrchestratorService`                      |
| Conectores plugáveis (Strategy)           | `Connector` / `BaseConnector` + `ConnectorRegistry` |
| Persistência em grafo (Neo4j)             | `PersistenceService` + `SchemaService`     |
| Modelagem LPG (Person, Company...)        | DTOs em `src/graph/dto/`                   |
| TTL granular por tipo de dado e fonte     | `TtlConfigService` + `TtlExpiryService`    |
| Motor de scoring                          | `ScoringService`                           |
| Habilitação dinâmica de fontes            | `CONNECTORS_ENABLED` lido pelo Registry    |
| LGPD / minimização (cpfMascarado)         | `BaseConnector.maskCpf()`                  |
| Conformidade analítica (rastreabilidade)  | `source` + `fetchedAt` em todo nó/aresta   |

## Acrescentando um novo conector (ex.: CEIS direto)

1. Crie `src/connectors/implementations/ceis.connector.ts` herdando de `BaseConnector`.
2. Implemente `execute(input)` retornando um `ConnectorResult`.
3. Injete no construtor do `ConnectorRegistry` e adicione ao array `all`.
4. Habilite no `.env`:

   ```
   CONNECTORS_ENABLED=PORTAL_TRANSPARENCIA,RECEITA_FEDERAL,CEIS
   ```

   E configure o TTL específico, se necessário:

   ```
   TTL_SANCTION_CEIS=604800
   ```

Pronto — o orquestrador passa a chamá-lo em paralelo nas próximas consultas.

## Observações para o TCC

- **Idempotência.** Toda escrita usa `MERGE`. Reexecutar uma consulta
  atualiza `fetchedAt` e `expiresAt` sem duplicar nós ou arestas.
- **Hard delete por TTL.** `DETACH DELETE` no nó remove suas arestas
  adjacentes, atendendo ao princípio de minimização da LGPD discutido
  na Seção 2.5 do artigo.
- **Rastreabilidade.** Toda aresta de coleta carrega `.source` e
  `.fetchedAt`, permitindo reconstruir o quem-coletou-quando exigido
  por auditoria de compliance.
- **Score reproduzível.** A fórmula em `ScoringService` é puramente
  topológica e não depende de pesos calibrados, o que viabiliza a
  validação contra casos conhecidos (Etapa 4 do cronograma).

## Subindo com Docker

Sobe a API e o Neo4j juntos, sem instalar o banco na máquina. Resolve também
o caso de nome de usuário do Windows com acento, que quebra o Neo4j Desktop:
o banco passa a rodar dentro do container.

```bash
cp .env.example .env     # ajuste NEO4J_PASSWORD e PT_API_KEY
npm run docker:up        # docker compose up -d --build
npm run docker:logs      # acompanha a API
npm run docker:down
```

- API em `http://localhost:3000`, Neo4j Browser em `http://localhost:7474`.
- Para não conflitar com um Neo4j já instalado, defina `NEO4J_HTTP_PORT`,
  `NEO4J_BOLT_PORT` e `PORT` no `.env`.
- `NEO4J_URI` é sobrescrito no compose para `neo4j://neo4j:7687`: dentro da
  rede do compose o host é o nome do serviço, não `localhost`.
- O `.env` não entra na imagem (está no `.dockerignore`); as variáveis são
  injetadas via `env_file`.

## Migrations

O DDL Cypher fica em `migrations/*.cypher`, aplicado em ordem de nome e
registrado em nós `:Migration`. Substitui o antigo `SchemaService`, que
mantinha as constraints em arrays no código.

```bash
npm run migrate          # aplica as pendentes (dev, via ts-node)
npm run migrate:prod     # idem, a partir de dist/
```

Por padrão a API também aplica as pendentes no boot; `MIGRATIONS_AUTO_RUN=false`
desliga esse comportamento.

Cada arquivo guarda um checksum SHA-256. Editar uma migration já aplicada
aborta a inicialização: o arquivo alterado nunca voltaria a rodar e o banco
ficaria divergente do repositório sem nenhum sinal. Para mudar o esquema,
crie um arquivo novo.

Um comando por vez, em transação implícita — o Neo4j não permite misturar
comandos de esquema e de dados na mesma transação. Por isso uma migration com
vários comandos não é atômica, e os arquivos usam `IF NOT EXISTS`.

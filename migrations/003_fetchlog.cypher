// Registro de ingestão consultado pelo CacheService para decidir se uma
// fonte já tem dado vigente para a entidade — o que evita a requisição
// externa redundante. A unicidade garante a idempotência do seu MERGE.

CREATE CONSTRAINT fetchlog_key IF NOT EXISTS
FOR (f:FetchLog) REQUIRE f.key IS UNIQUE;

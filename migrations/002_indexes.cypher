// Índices de apoio às consultas de conformidade.
//
// expires_at_node é o que torna barata a varredura horária do job de TTL:
// sem ele, cada passagem faria scan completo de todos os :CacheNode.

CREATE INDEX person_nome IF NOT EXISTS
FOR (p:Person) ON (p.nome);

CREATE INDEX company_razao IF NOT EXISTS
FOR (c:Company) ON (c.razaoSocial);

CREATE INDEX address_geo IF NOT EXISTS
FOR (a:Address) ON (a.municipio, a.uf);

CREATE INDEX expires_at_node IF NOT EXISTS
FOR (n:CacheNode) ON (n.expiresAt);

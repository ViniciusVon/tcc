// Restrições de unicidade do esquema lógico (Quadro 2 do TCC).
// São condição necessária para a idempotência do MERGE usado na ingestão:
// sem unicidade declarada, requisições concorrentes produzem nós duplicados.

// Nome legado da versão anterior do esquema. O Neo4j recusa criar uma
// constraint equivalente sob outro nome, então a antiga sai primeiro; os
// nomes passam a ser exatamente os do Quadro 2.
DROP CONSTRAINT estab_cnpj_full IF EXISTS;

CREATE CONSTRAINT person_cpf IF NOT EXISTS
FOR (p:Person) REQUIRE p.cpfMascarado IS UNIQUE;

CREATE CONSTRAINT company_cnpj IF NOT EXISTS
FOR (c:Company) REQUIRE c.cnpj IS UNIQUE;

CREATE CONSTRAINT establishment_cnpj IF NOT EXISTS
FOR (e:Establishment) REQUIRE e.cnpjCompleto IS UNIQUE;

CREATE CONSTRAINT cnae_codigo IF NOT EXISTS
FOR (cn:CNAE) REQUIRE cn.codigo IS UNIQUE;

CREATE CONSTRAINT sanction_id IF NOT EXISTS
FOR (s:Sanction) REQUIRE s.id IS UNIQUE;

CREATE CONSTRAINT process_numero IF NOT EXISTS
FOR (pr:Process) REQUIRE pr.numero IS UNIQUE;

CREATE CONSTRAINT address_unique IF NOT EXISTS
FOR (a:Address) REQUIRE (a.cep, a.numero, a.complemento) IS UNIQUE;

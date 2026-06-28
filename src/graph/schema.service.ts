import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Neo4jService } from '../neo4j/neo4j.service';

/**
 * Executa, na inicialização da aplicação, o DDL Cypher idempotente
 * (constraints e índices) que materializa o esquema descrito no TCC.
 */
@Injectable()
export class SchemaService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchemaService.name);

  private readonly constraints: string[] = [
    `CREATE CONSTRAINT person_cpf      IF NOT EXISTS FOR (p:Person)        REQUIRE p.cpfMascarado IS UNIQUE`,
    `CREATE CONSTRAINT company_cnpj    IF NOT EXISTS FOR (c:Company)       REQUIRE c.cnpj IS UNIQUE`,
    `CREATE CONSTRAINT estab_cnpj_full IF NOT EXISTS FOR (e:Establishment) REQUIRE e.cnpjCompleto IS UNIQUE`,
    `CREATE CONSTRAINT cnae_codigo     IF NOT EXISTS FOR (n:CNAE)          REQUIRE n.codigo IS UNIQUE`,
    `CREATE CONSTRAINT sanction_id     IF NOT EXISTS FOR (s:Sanction)      REQUIRE s.id IS UNIQUE`,
    `CREATE CONSTRAINT process_numero  IF NOT EXISTS FOR (pr:Process)      REQUIRE pr.numero IS UNIQUE`,
    `CREATE CONSTRAINT address_unique  IF NOT EXISTS FOR (a:Address)       REQUIRE (a.cep, a.numero, a.complemento) IS UNIQUE`,
  ];

  private readonly indexes: string[] = [
    `CREATE INDEX person_nome     IF NOT EXISTS FOR (p:Person)    ON (p.nome)`,
    `CREATE INDEX company_razao   IF NOT EXISTS FOR (c:Company)   ON (c.razaoSocial)`,
    `CREATE INDEX address_geo     IF NOT EXISTS FOR (a:Address)   ON (a.municipio, a.uf)`,
    `CREATE INDEX expires_at_node IF NOT EXISTS FOR (n:CacheNode) ON (n.expiresAt)`,
  ];

  constructor(private readonly neo4j: Neo4jService) {}

  async onApplicationBootstrap(): Promise<void> {
    this.logger.log('Applying graph schema (constraints + indexes)...');
    for (const c of this.constraints) await this.neo4j.runRaw(c);
    for (const i of this.indexes) await this.neo4j.runRaw(i);
    this.logger.log('Graph schema is ready.');
  }
}

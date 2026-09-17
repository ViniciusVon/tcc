import { Injectable, Logger } from '@nestjs/common';
import { Neo4jService } from '../neo4j/neo4j.service';
import { ConnectorResult } from './dto/connector-result.dto';
import { TtlConfigService } from '../connectors/ttl.config';

/**
 * Persiste um ConnectorResult no grafo, aplicando MERGE idempotente e
 * gravando as propriedades de TTL (source, fetchedAt, expiresAt) em
 * cada nó e aresta sob política de cache.
 *
 * Convenção: tudo que vem de fonte externa recebe label adicional :CacheNode.
 */
@Injectable()
export class PersistenceService {
  private readonly logger = new Logger(PersistenceService.name);

  constructor(
    private readonly neo4j: Neo4jService,
    private readonly ttl: TtlConfigService,
  ) {}

  async persist(result: ConnectorResult): Promise<void> {
    const source = result.source;
    const now = new Date().toISOString();

    // 1) Companies
    for (const c of result.companies) {
      await this.neo4j.write(
        `
        MERGE (c:Company:CacheNode {cnpj: $cnpj})
        SET c.razaoSocial = coalesce($razaoSocial, c.razaoSocial),
            c.situacao = coalesce($situacao, c.situacao),
            c.dataAbertura = coalesce(date($dataAbertura), c.dataAbertura),
            c.capitalSocial = coalesce($capitalSocial, c.capitalSocial),
            c.naturezaJuridica = coalesce($naturezaJuridica, c.naturezaJuridica),
            c.source = $source,
            c.fetchedAt = datetime($now),
            c.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        { ...c, source, now, ttl: this.ttl.for('Company', source) },
      );
    }

    // 2) Establishments + HAS_ESTABLISHMENT
    for (const { company, estab } of result.establishments) {
      await this.neo4j.write(
        `
        MERGE (e:Establishment:CacheNode {cnpjCompleto: $cnpjCompleto})
        SET e.tipo = $tipo,
            e.dataInicio = coalesce(date($dataInicio), e.dataInicio),
            e.source = $source,
            e.fetchedAt = datetime($now),
            e.expiresAt = datetime($now) + duration({seconds: $ttl})
        WITH e
        MATCH (c:Company {cnpj: $company})
        MERGE (c)-[:HAS_ESTABLISHMENT]->(e)
        `,
        { ...estab, company, source, now, ttl: this.ttl.for('Establishment', source) },
      );
    }

    // 3) CNAEs + PERFORMS
    for (const { estab, cnae } of result.cnaes) {
      await this.neo4j.write(
        `
        MERGE (n:CNAE {codigo: $codigo})
        SET n.descricao = coalesce($descricao, n.descricao)
        WITH n
        MATCH (e:Establishment {cnpjCompleto: $estab})
        MERGE (e)-[r:PERFORMS]->(n)
        SET r.principal = $principal,
            r.source = $source,
            r.fetchedAt = datetime($now),
            r.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        { ...cnae, estab, source, now, ttl: this.ttl.for('CNAE', source) },
      );
    }

    // 4) Persons
    for (const p of result.persons) {
      await this.neo4j.write(
        `
        MERGE (p:Person:CacheNode {cpfMascarado: $cpfMascarado})
        SET p.nome = coalesce($nome, p.nome),
            p.classificacao = coalesce($classificacao, p.classificacao),
            p.source = $source,
            p.fetchedAt = datetime($now),
            p.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        { ...p, source, now, ttl: this.ttl.for('Person', source) },
      );
    }

    // 5) Addresses (do estabelecimento)
    for (const { estab, address, tipo } of result.estabAddresses) {
      await this.neo4j.write(
        `
        MERGE (a:Address:CacheNode {cep: $cep, numero: $numero, complemento: $complemento})
        SET a.logradouro = $logradouro, a.municipio = $municipio, a.uf = $uf,
            a.source = $source,
            a.fetchedAt = datetime($now),
            a.expiresAt = datetime($now) + duration({seconds: $ttl})
        WITH a
        MATCH (e:Establishment {cnpjCompleto: $estab})
        MERGE (e)-[r:HAS_ADDRESS]->(a)
        SET r.tipo = $relTipo,
            r.source = $source,
            r.fetchedAt = datetime($now),
            r.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        {
          ...address, estab, relTipo: tipo, source, now,
          ttl: this.ttl.for('Address', source),
        },
      );
    }

    // 6) Residências (RESIDES_AT)
    for (const { person, address } of result.residences) {
      await this.neo4j.write(
        `
        MERGE (a:Address:CacheNode {cep: $cep, numero: $numero, complemento: $complemento})
        SET a.logradouro = $logradouro, a.municipio = $municipio, a.uf = $uf,
            a.source = $source,
            a.fetchedAt = datetime($now),
            a.expiresAt = datetime($now) + duration({seconds: $ttl})
        WITH a
        MATCH (p:Person {cpfMascarado: $person})
        MERGE (p)-[r:RESIDES_AT]->(a)
        SET r.source = $source,
            r.fetchedAt = datetime($now),
            r.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        { ...address, person, source, now, ttl: this.ttl.for('Address', source) },
      );
    }

    // 7) Partnerships (Person|Company -> Company)
    for (const part of result.partnerships) {
      await this.neo4j.write(
        `
        MATCH (from) WHERE from.cpfMascarado = $fromKey OR from.cnpj = $fromKey
        MATCH (to:Company {cnpj: $toCnpj})
        MERGE (from)-[r:IS_PARTNER_OF]->(to)
        SET r.qualificacao = $qualificacao,
            r.percentualCapital = $percentualCapital,
            r.dataEntrada = coalesce(date($dataEntrada), r.dataEntrada),
            r.source = $source,
            r.fetchedAt = datetime($now),
            r.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        {
          fromKey: part.fromCpfOrCnpj,
          toCnpj: part.toCnpj,
          ...part.rel,
          source, now,
          ttl: this.ttl.for('Partnership', source),
        },
      );
    }

    // 8) Sanctions + HAS_SANCTION
    for (const s of result.sanctions) {
      await this.neo4j.write(
        `
        MERGE (s:Sanction:CacheNode {id: $id})
        SET s.tipo = $tipo, s.orgao = $orgao,
            s.dataInicio = coalesce(date($dataInicio), s.dataInicio),
            s.dataFim = coalesce(date($dataFim), s.dataFim),
            s.fundamento = coalesce($fundamento, s.fundamento),
            s.source = $source,
            s.fetchedAt = datetime($now),
            s.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        { ...s, source, now, ttl: this.ttl.for('Sanction', source) },
      );
    }

    for (const link of result.entitySanctions) {
      // Quando a fonte identifica a entidade sancionada, garantimos que ela
      // exista antes de ligar a aresta. O ON CREATE SET é deliberado: se o
      // nó já veio da Receita, seu source e seu TTL (mais longos) não podem
      // ser rebaixados pelo stub da fonte de sanções.
      const ensure =
        link.entityLabel === 'Company'
          ? `MERGE (entity:Company {cnpj: $key})
             ON CREATE SET entity:CacheNode,
                           entity.razaoSocial = $entityName,
                           entity.situacao = 'DESCONHECIDA',
                           entity.source = $source,
                           entity.fetchedAt = datetime($now),
                           entity.expiresAt = datetime($now) + duration({seconds: $entityTtl})`
          : link.entityLabel === 'Person'
          ? `MERGE (entity:Person {cpfMascarado: $key})
             ON CREATE SET entity:CacheNode,
                           entity.nome = $entityName,
                           entity.classificacao = 'NATURAL',
                           entity.source = $source,
                           entity.fetchedAt = datetime($now),
                           entity.expiresAt = datetime($now) + duration({seconds: $entityTtl})`
          : `MATCH (entity) WHERE entity.cpfMascarado = $key OR entity.cnpj = $key`;

      await this.neo4j.write(
        `
        ${ensure}
        WITH entity
        MATCH (s:Sanction {id: $sid})
        MERGE (entity)-[r:HAS_SANCTION]->(s)
        SET r.source = $source,
            r.fetchedAt = datetime($now),
            r.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        {
          key: link.entityKey,
          sid: link.sanctionId,
          entityName: link.entityName,
          entityTtl: this.ttl.for(link.entityLabel ?? 'Company', source),
          source, now,
          ttl: this.ttl.for('Sanction', source),
        },
      );
    }

    // 9) Processes + papel (4 variantes)
    for (const p of result.processes) {
      await this.neo4j.write(
        `
        MERGE (pr:Process:CacheNode {numero: $numero})
        SET pr.tipo = coalesce($tipo, pr.tipo),
            pr.vara = coalesce($vara, pr.vara),
            pr.status = coalesce($status, pr.status),
            pr.dataDistribuicao = coalesce(date($dataDistribuicao), pr.dataDistribuicao),
            pr.source = $source,
            pr.fetchedAt = datetime($now),
            pr.expiresAt = datetime($now) + duration({seconds: $ttl})
        `,
        { ...p, source, now, ttl: this.ttl.for('Process', source) },
      );
    }

    for (const link of result.entityProcesses) {
      // role é validado no DTO; concatenamos diretamente (não vem do usuário)
      const cypher = `
        MATCH (entity) WHERE entity.cpfMascarado = $key OR entity.cnpj = $key
        MATCH (pr:Process {numero: $numero})
        MERGE (entity)-[r:${link.role}]->(pr)
        SET r.source = $source,
            r.fetchedAt = datetime($now),
            r.expiresAt = datetime($now) + duration({seconds: $ttl})
      `;
      await this.neo4j.write(cypher, {
        key: link.entityKey, numero: link.processNumero, source, now,
        ttl: this.ttl.for('Process', source),
      });
    }

    this.logger.log(
      `Persisted source=${source}: ${result.companies.length} co, ${result.persons.length} pe, ` +
      `${result.sanctions.length} sa, ${result.processes.length} pr`,
    );
  }
}

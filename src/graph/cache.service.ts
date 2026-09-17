import { Injectable, Logger } from '@nestjs/common';
import { Neo4jService } from '../neo4j/neo4j.service';
import { TtlConfigService } from '../connectors/ttl.config';

/**
 * Decide se uma fonte já possui dado vigente no grafo para a entidade
 * consultada — é o que transforma o TTL de mera política de retenção em
 * cache de fato, evitando a requisição externa redundante.
 *
 * O registro é feito em nós :FetchLog, e não nas entidades de domínio, por
 * causa do resultado vazio: quando o CEIS responde que um CNPJ não tem
 * sanção, não há nó de domínio onde gravar "já perguntei". Sem esse
 * registro, toda consulta sobre entidade sem sanção repetiria a chamada
 * externa para sempre — justamente o caso mais comum.
 *
 * O :FetchLog carrega também o rótulo :CacheNode, de modo que o job de
 * expiração o remove junto com os demais dados vencidos (LGPD: a chave
 * consultada é dado pessoal quando se trata de CPF mascarado).
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);

  constructor(
    private readonly neo4j: Neo4jService,
    private readonly ttl: TtlConfigService,
  ) {}

  /** Identidade do par (fonte, entidade consultada). */
  private key(source: string, entityKey: string): string {
    return `${source}|${entityKey}`;
  }

  /** true = há ingestão vigente; a chamada externa pode ser dispensada. */
  async isFresh(source: string, entityKey: string): Promise<boolean> {
    const rows = await this.neo4j.read<{ fresh: boolean }>(
      `
      MATCH (f:FetchLog {key: $key})
      RETURN f.expiresAt > datetime() AS fresh
      `,
      { key: this.key(source, entityKey) },
    );
    return rows.length > 0 && rows[0].fresh === true;
  }

  /** Marca a ingestão desta fonte para esta entidade, com TTL por fonte. */
  async record(source: string, entityKey: string): Promise<void> {
    const ttl = this.ttl.for('Fetch', source);
    await this.neo4j.write(
      `
      MERGE (f:FetchLog:CacheNode {key: $key})
      SET f.source = $source,
          f.entityKey = $entityKey,
          f.fetchedAt = datetime($now),
          f.expiresAt = datetime($now) + duration({seconds: $ttl})
      `,
      {
        key: this.key(source, entityKey),
        source,
        entityKey,
        now: new Date().toISOString(),
        ttl,
      },
    );
  }
}

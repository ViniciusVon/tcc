import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Neo4jService } from '../neo4j/neo4j.service';

/**
 * Job de expiração TTL. Roda a cada hora, faz DETACH DELETE em nós
 * expirados (LGPD-friendly) e remove arestas expiradas isoladamente.
 * Pode ser disparado manualmente via OrchestratorService.
 */
@Injectable()
export class TtlExpiryService {
  private readonly logger = new Logger(TtlExpiryService.name);

  constructor(private readonly neo4j: Neo4jService) {}

  @Cron(CronExpression.EVERY_HOUR)
  async runScheduled(): Promise<void> {
    await this.runOnce();
  }

  async runOnce(): Promise<{ nodesDeleted: number; relsDeleted: number }> {
    // O stream de linhas vai direto para o CALL: é sobre essas linhas que o
    // servidor forma os lotes. Um collect() antes reduziria tudo a uma única
    // linha e o batching viraria letra morta.
    const nodes = await this.neo4j.runInTransactions(
      `
      MATCH (n:CacheNode) WHERE n.expiresAt < datetime()
      CALL { WITH n DETACH DELETE n } IN TRANSACTIONS OF 500 ROWS
      `,
    );

    const rels = await this.neo4j.runInTransactions(
      `
      MATCH ()-[r]->()
      WHERE r.expiresAt IS NOT NULL AND r.expiresAt < datetime()
      CALL { WITH r DELETE r } IN TRANSACTIONS OF 500 ROWS
      `,
    );

    const nodesDeleted = nodes.nodesDeleted;
    const relsDeleted = rels.relationshipsDeleted;

    this.logger.log(`TTL expiry: nodes=${nodesDeleted} rels=${relsDeleted}`);
    return { nodesDeleted, relsDeleted };
  }
}

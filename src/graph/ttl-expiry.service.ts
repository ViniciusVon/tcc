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
    const [{ nodesDeleted }] = await this.neo4j.write<{ nodesDeleted: number }>(
      `
      MATCH (n:CacheNode) WHERE n.expiresAt < datetime()
      WITH collect(n) AS expired
      CALL {
        WITH expired
        UNWIND expired AS n DETACH DELETE n
      } IN TRANSACTIONS OF 500 ROWS
      RETURN size(expired) AS nodesDeleted
      `,
    );

    const [{ relsDeleted }] = await this.neo4j.write<{ relsDeleted: number }>(
      `
      MATCH ()-[r]->()
      WHERE r.expiresAt IS NOT NULL AND r.expiresAt < datetime()
      WITH collect(r) AS expired
      CALL {
        WITH expired
        UNWIND expired AS r DELETE r
      } IN TRANSACTIONS OF 500 ROWS
      RETURN size(expired) AS relsDeleted
      `,
    );

    this.logger.log(`TTL expiry: nodes=${nodesDeleted} rels=${relsDeleted}`);
    return { nodesDeleted, relsDeleted };
  }
}

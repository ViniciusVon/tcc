import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Driver, Session, SessionMode, session } from 'neo4j-driver';
import { NEO4J_DRIVER } from './neo4j.constants';

/**
 * Wrapper fino sobre o driver oficial. Centraliza abertura/fechamento de
 * sessões e expõe conveniências de leitura/escrita transacionais.
 */
@Injectable()
export class Neo4jService {
  constructor(
    @Inject(NEO4J_DRIVER) private readonly driver: Driver,
    private readonly config: ConfigService,
  ) {}

  private getSession(mode: SessionMode = session.WRITE): Session {
    return this.driver.session({
      database: this.config.get<string>('NEO4J_DATABASE', 'neo4j'),
      defaultAccessMode: mode,
    });
  }

  async read<T = Record<string, unknown>>(
    cypher: string,
    params: Record<string, unknown> = {},
  ): Promise<T[]> {
    const s = this.getSession(session.READ);
    try {
      const result = await s.executeRead((tx) => tx.run(cypher, params));
      return result.records.map((r) => r.toObject() as T);
    } finally {
      await s.close();
    }
  }

  async write<T = Record<string, unknown>>(
    cypher: string,
    params: Record<string, unknown> = {},
  ): Promise<T[]> {
    const s = this.getSession(session.WRITE);
    try {
      const result = await s.executeWrite((tx) => tx.run(cypher, params));
      return result.records.map((r) => r.toObject() as T);
    } finally {
      await s.close();
    }
  }

  async runRaw(cypher: string, params: Record<string, unknown> = {}): Promise<void> {
    const s = this.getSession(session.WRITE);
    try {
      await s.run(cypher, params);
    } finally {
      await s.close();
    }
  }

  async close(): Promise<void> {
    await this.driver.close();
  }
}

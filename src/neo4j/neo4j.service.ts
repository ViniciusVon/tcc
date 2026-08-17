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

  /**
   * Converte `undefined` em `null` nos parâmetros de primeiro nível.
   *
   * O packstream do driver omite do mapa enviado toda chave cujo valor seja
   * `undefined`, e o servidor então rejeita a query com "Expected
   * parameter(s): x". Como os DTOs têm vários campos opcionais que só
   * chegam preenchidos em parte das respostas das APIs, a normalização fica
   * aqui — único ponto por onde todas as queries passam.
   *
   * `null` é o valor semanticamente correto para o SET: em
   * `coalesce($x, n.x)` ele preserva o que já estava gravado no nó.
   * Chave ausente por engano (ex.: erro de digitação no Cypher) continua
   * gerando o erro do servidor, que é o comportamento desejado.
   */
  private normalizeParams(params: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params)) {
      out[k] = v === undefined ? null : v;
    }
    return out;
  }

  async read<T = Record<string, unknown>>(
    cypher: string,
    params: Record<string, unknown> = {},
  ): Promise<T[]> {
    const s = this.getSession(session.READ);
    try {
      const result = await s.executeRead((tx) => tx.run(cypher, this.normalizeParams(params)));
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
      const result = await s.executeWrite((tx) => tx.run(cypher, this.normalizeParams(params)));
      return result.records.map((r) => r.toObject() as T);
    } finally {
      await s.close();
    }
  }

  async runRaw(cypher: string, params: Record<string, unknown> = {}): Promise<void> {
    const s = this.getSession(session.WRITE);
    try {
      await s.run(cypher, this.normalizeParams(params));
    } finally {
      await s.close();
    }
  }

  /**
   * Executa em transação implícita (auto-commit) e devolve os contadores de
   * escrita apurados pelo próprio servidor.
   *
   * Queries com `CALL { ... } IN TRANSACTIONS` só rodam assim: o servidor as
   * recusa dentro da transação explícita aberta por `write()`, já que o
   * ponto do construtor é justamente abrir várias transações internas.
   *
   * Os contadores vêm do summary porque uma query que delega a escrita ao
   * subquery batched não tem como devolver a contagem via RETURN.
   */
  async runInTransactions(
    cypher: string,
    params: Record<string, unknown> = {},
  ): Promise<{ nodesDeleted: number; relationshipsDeleted: number }> {
    const s = this.getSession(session.WRITE);
    try {
      const result = await s.run(cypher, this.normalizeParams(params));
      const updates = result.summary.counters.updates();
      return {
        nodesDeleted: updates.nodesDeleted,
        relationshipsDeleted: updates.relationshipsDeleted,
      };
    } finally {
      await s.close();
    }
  }

  async close(): Promise<void> {
    await this.driver.close();
  }
}

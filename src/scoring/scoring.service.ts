import { Injectable, Logger } from '@nestjs/common';
import { Neo4jService } from '../neo4j/neo4j.service';

/**
 * Motor de scoring relacional (Etapa 3 do plano de trabalho).
 *
 * O score base é a soma de 1/d^2 sobre as sanções alcançáveis em até
 * `maxHops` arestas a partir da empresa-alvo. Pesos por tipo de aresta
 * e por tipo de sanção podem ser parametrizados; a versão atual usa
 * pesos uniformes para servir de baseline reproduzível no TCC.
 */
@Injectable()
export class ScoringService {
  private readonly logger = new Logger(ScoringService.name);
  private readonly maxHops = 5;

  constructor(private readonly neo4j: Neo4jService) {}

  async scoreCompany(cnpjRaiz: string): Promise<{
    scoreRelacional: number;
    evidencias: { sancao: string; distancia: number }[];
  }> {
    const rows = await this.neo4j.read<{
      sancao: string;
      distancia: number;
    }>(
      `
      MATCH (alvo:Company {cnpj: $cnpj})
      OPTIONAL MATCH path = (alvo)-[*1..${this.maxHops}]-(s:Sanction)
      WITH s, min(length(path)) AS d
      WHERE s IS NOT NULL
      RETURN s.tipo + ' (' + s.id + ')' AS sancao, d AS distancia
      ORDER BY distancia ASC
      `,
      { cnpj: cnpjRaiz },
    );

    const score = rows.reduce(
      (acc, r) => acc + 1 / (r.distancia * r.distancia),
      0,
    );

    return { scoreRelacional: Number(score.toFixed(4)), evidencias: rows };
  }
}

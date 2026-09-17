import { Injectable, Logger } from '@nestjs/common';
import { ConnectorRegistry } from '../connectors/connector.registry';
import { PersistenceService } from '../graph/persistence.service';
import { CacheService } from '../graph/cache.service';
import { ScoringService } from '../scoring/scoring.service';
import { Connector, ConsultaInput } from '../connectors/connector.interface';
import { ConsultaResultDto } from './dto/consulta-result.dto';

/**
 * Orquestrador central (Newman, 2021): mediador entre conectores,
 * camada de persistência e motor de scoring.
 *
 * Fluxo de uma consulta:
 *   1. Seleciona conectores habilitados.
 *   2. Separa os que já têm ingestão vigente no grafo (cache hit) dos que
 *      precisam ser chamados (cache miss).
 *   3. Executa em paralelo apenas os de cache miss.
 *   4. Persiste cada ConnectorResult e registra a ingestão.
 *   5. Dispara o ScoringService sobre a entidade-alvo, que lê o grafo
 *      inteiro — dado recém-ingerido e dado ainda vigente de consultas
 *      anteriores, indistintamente.
 *   6. Retorna sumário consolidado com as métricas de cache.
 */
@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly registry: ConnectorRegistry,
    private readonly persistence: PersistenceService,
    private readonly cache: CacheService,
    private readonly scoring: ScoringService,
  ) {}

  /**
   * Identidade da entidade consultada, usada como chave de cache.
   * Normalizada para que a mesma entidade produza sempre a mesma chave,
   * independentemente da formatação recebida na requisição.
   */
  private entityKey(input: ConsultaInput): string {
    if (input.cnpj) return `cnpj:${input.cnpj.replace(/\D/g, '')}`;
    return `cpf:${input.cpfMascarado ?? ''}`;
  }

  async consultar(input: ConsultaInput): Promise<ConsultaResultDto> {
    const enabled = this.registry.getEnabled();
    const entityKey = this.entityKey(input);

    // 2) Particiona por vigência da ingestão anterior.
    const frescor = await Promise.all(
      enabled.map((c) => this.cache.isFresh(c.source, entityKey)),
    );
    const aChamar: Connector[] = [];
    const emCache: Connector[] = [];
    enabled.forEach((c, i) => (frescor[i] ? emCache : aChamar).push(c));

    this.logger.log(
      `Consulta ${entityKey}: ${aChamar.length} conector(es) a chamar, ` +
      `${emCache.length} servido(s) pelo cache em grafo`,
    );

    // 3) Só o que está vencido vai à rede.
    const settled = await Promise.allSettled(
      aChamar.map((c) => c.execute(input)),
    );

    const fontesConsultadas: string[] = [];
    const totaisPersistidos: Record<string, number> = {};

    for (let i = 0; i < settled.length; i++) {
      const conn = aChamar[i];
      const s = settled[i];
      if (s.status !== 'fulfilled') {
        this.logger.error(`Connector ${conn.source} falhou: ${s.reason}`);
        continue;
      }
      const result = s.value;
      fontesConsultadas.push(conn.source);
      await this.persistence.persist(result);

      // 4) Só registra a ingestão após persistir: uma falha de escrita não
      // pode deixar o cache marcado como vigente sem o dado correspondente.
      await this.cache.record(conn.source, entityKey);

      totaisPersistidos[conn.source] =
        result.companies.length +
        result.persons.length +
        result.sanctions.length +
        result.processes.length;
    }

    const response: ConsultaResultDto = {
      cnpj: input.cnpj,
      cpfMascarado: input.cpfMascarado,
      fontesConsultadas,
      fontesEmCache: emCache.map((c) => c.source),
      chamadasEvitadas: emCache.length,
      totaisPersistidos,
    };

    if (input.cnpj) {
      const cnpjRaiz = input.cnpj.replace(/\D/g, '').slice(0, 8);
      const score = await this.scoring.scoreCompany(cnpjRaiz);
      response.scoreRelacional = score.scoreRelacional;
      response.evidencias = score.evidencias;
    }

    return response;
  }
}

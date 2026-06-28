import { Injectable, Logger } from '@nestjs/common';
import { ConnectorRegistry } from '../connectors/connector.registry';
import { PersistenceService } from '../graph/persistence.service';
import { ScoringService } from '../scoring/scoring.service';
import { ConsultaInput } from '../connectors/connector.interface';
import { ConsultaResultDto } from './dto/consulta-result.dto';

/**
 * Orquestrador central (Newman, 2021): mediador entre conectores,
 * camada de persistência e motor de scoring.
 *
 * Fluxo de uma consulta:
 *   1. Seleciona conectores habilitados.
 *   2. Executa-os em paralelo (Promise.allSettled).
 *   3. Persiste cada ConnectorResult via PersistenceService.
 *   4. Dispara o ScoringService sobre a entidade-alvo.
 *   5. Retorna sumário consolidado.
 */
@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly registry: ConnectorRegistry,
    private readonly persistence: PersistenceService,
    private readonly scoring: ScoringService,
  ) {}

  async consultar(input: ConsultaInput): Promise<ConsultaResultDto> {
    const connectors = this.registry.getEnabled();
    this.logger.log(`Dispatching ${connectors.length} connectors for input=${JSON.stringify(input)}`);

    const settled = await Promise.allSettled(
      connectors.map((c) => c.execute(input)),
    );

    const fontesConsultadas: string[] = [];
    const totaisPersistidos: Record<string, number> = {};

    for (let i = 0; i < settled.length; i++) {
      const conn = connectors[i];
      const s = settled[i];
      if (s.status !== 'fulfilled') {
        this.logger.error(`Connector ${conn.source} falhou: ${s.reason}`);
        continue;
      }
      const result = s.value;
      fontesConsultadas.push(conn.source);
      await this.persistence.persist(result);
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

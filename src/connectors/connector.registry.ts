import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Connector } from './connector.interface';
import { CeisConnector } from './implementations/ceis.connector';
import { CnepConnector } from './implementations/cnep.connector';
import { ReceitaFederalConnector } from './implementations/receita-federal.connector';

/**
 * Registry com habilitação dinâmica (Etapa 2 do plano de trabalho).
 * Para acrescentar um novo conector basta injetar a classe aqui;
 * o consumidor decide quais ligar via CONNECTORS_ENABLED no .env.
 */
@Injectable()
export class ConnectorRegistry {
  private readonly logger = new Logger(ConnectorRegistry.name);
  private readonly all: Connector[];

  constructor(
    private readonly config: ConfigService,
    rf: ReceitaFederalConnector,
    ceis: CeisConnector,
    cnep: CnepConnector,
  ) {
    // A Receita vem primeiro por trazer as entidades estruturais; CEIS e
    // CNEP apenas as anexam sanções.
    this.all = [rf, ceis, cnep];
  }

  /** Conectores ativos para esta consulta (filtrados por env). */
  getEnabled(): Connector[] {
    const enabled = (this.config.get<string>('CONNECTORS_ENABLED', '') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (enabled.length === 0) return this.all;
    return this.all.filter((c) => enabled.includes(c.source));
  }

  list(): { source: string; description: string }[] {
    return this.all.map((c) => ({ source: c.source, description: c.description }));
  }
}

import { ConnectorResult } from '../graph/dto/connector-result.dto';

export interface ConsultaInput {
  cnpj?: string;       // 8 ou 14 dígitos
  cpfMascarado?: string;
}

/**
 * Contrato comum a todos os conectores plugáveis.
 * Estratégia (Gamma et al., 1994): o orquestrador chama execute() sem
 * conhecer o tipo concreto, e o registry decide quais conectores rodar.
 */
export interface Connector {
  readonly source: string;      // ex: 'PORTAL_TRANSPARENCIA'
  readonly description: string;
  execute(input: ConsultaInput): Promise<ConnectorResult>;
}

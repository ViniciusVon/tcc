import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { BaseConnector } from '../base.connector';
import { ConsultaInput } from '../connector.interface';
import { ConnectorResult } from '../../graph/dto/connector-result.dto';

/**
 * Conector do Portal da Transparência.
 *
 * Endpoint usado como exemplo:
 *   GET /api-de-dados/ceis?cnpjSancionado={cnpj}&pagina=1
 *
 * A chave de API vai no header `chave-api-dados`.
 * Documentação: https://api.portaldatransparencia.gov.br/swagger-ui/index.html
 */
@Injectable()
export class PortalTransparenciaConnector extends BaseConnector {
  readonly source = 'PORTAL_TRANSPARENCIA';
  readonly description = 'Portal da Transparência (CEIS, CNEP, contratos, sanções)';

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  async execute(input: ConsultaInput): Promise<ConnectorResult> {
    const result = this.emptyResult();
    if (!input.cnpj) return result;

    const cnpj = this.onlyDigits(input.cnpj);
    const baseUrl = this.config.getOrThrow<string>('PT_BASE_URL');
    const apiKey = this.config.getOrThrow<string>('PT_API_KEY');

    try {
      const resp = await firstValueFrom(
        this.http.get<PortalCeisItem[]>(`${baseUrl}/ceis`, {
          headers: { 'chave-api-dados': apiKey },
          params: { cnpjSancionado: cnpj, pagina: 1 },
        }),
      );

      for (const item of resp.data ?? []) {
        result.sanctions.push({
          id: `CEIS-${item.id ?? item.numeroProcesso ?? cnpj}`,
          tipo: item.tipoSancao?.descricaoResumida ?? 'CEIS',
          orgao: item.orgaoSancionador?.nome ?? '',
          dataInicio: this.toIsoDate(item.dataInicioSancao),
          dataFim: this.toIsoDate(item.dataFimSancao),
          fundamento: item.fundamentacaoLegal,
        });
        result.entitySanctions.push({
          entityKey: cnpj.length === 14 ? cnpj.slice(0, 8) : cnpj,
          sanctionId: `CEIS-${item.id ?? item.numeroProcesso ?? cnpj}`,
        });
      }

      this.logger.log(`PT/CEIS: ${result.sanctions.length} sanções para cnpj=${cnpj}`);
    } catch (err) {
      this.logger.error(`PT/CEIS falhou: ${(err as Error).message}`);
    }

    return result;
  }
}

// Tipagem mínima da resposta esperada (Portal da Transparência - CEIS)
interface PortalCeisItem {
  id?: number;
  numeroProcesso?: string;
  dataInicioSancao?: string;
  dataFimSancao?: string;
  fundamentacaoLegal?: string;
  tipoSancao?: { descricaoResumida?: string };
  orgaoSancionador?: { nome?: string };
}

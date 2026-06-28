import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { BaseConnector } from '../base.connector';
import { ConsultaInput } from '../connector.interface';
import { ConnectorResult } from '../../graph/dto/connector-result.dto';

/**
 * Conector da Receita Federal via BrasilAPI.
 *
 * Endpoint: GET https://brasilapi.com.br/api/cnpj/v1/{cnpj14}
 *
 * Discussão arquitetural (Seção 3 do TCC):
 *   A fonte semântica é a Receita Federal — base autoritativa de
 *   pessoas jurídicas no Brasil. O intermediário técnico é a BrasilAPI,
 *   que espelha o dataset oficial mensal e o expõe como REST. O
 *   conector preserva `source = 'RECEITA_FEDERAL'` para que o grafo
 *   carregue a origem semântica do dado, não o veículo de transporte.
 *   Trocar a BrasilAPI por Cnpja, ReceitaWS ou um leitor do CSV bulk
 *   afeta SOMENTE este arquivo — é a propriedade plugável que a
 *   arquitetura defende.
 */
@Injectable()
export class ReceitaFederalConnector extends BaseConnector {
  readonly source = 'RECEITA_FEDERAL';
  readonly description = 'Cadastro de pessoas jurídicas e quadro societário (via BrasilAPI)';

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
    if (cnpj.length !== 14) {
      this.logger.warn(`CNPJ deve ter 14 dígitos para consulta na Receita; recebido ${cnpj.length}`);
      return result;
    }

    const baseUrl = this.config.get<string>(
      'BRASIL_API_BASE_URL',
      'https://brasilapi.com.br/api',
    );

    try {
      const resp = await firstValueFrom(
        this.http.get<BrasilApiCnpjResponse>(`${baseUrl}/cnpj/v1/${cnpj}`),
      );
      this.map(resp.data, result);
      this.logger.log(`BrasilAPI/CNPJ: ok para ${cnpj} (${resp.data.razao_social})`);
    } catch (err: any) {
      const status = err.response?.status;
      if (status === 404) {
        this.logger.warn(`CNPJ ${cnpj} não encontrado na Receita`);
      } else if (status === 429) {
        this.logger.error(`Rate limit BrasilAPI atingido para ${cnpj}`);
      } else {
        this.logger.error(`BrasilAPI falhou para ${cnpj}: ${err.message}`);
      }
    }

    return result;
  }

  /**
   * Mapeia o payload da BrasilAPI para o ConnectorResult unificado.
   * Mantém a lógica de tradução isolada para facilitar o teste de
   * unidade (TCC Etapa 4) e a substituição futura por outro provedor.
   */
  private map(data: BrasilApiCnpjResponse, out: ConnectorResult): void {
    const raiz = data.cnpj.slice(0, 8);

    // 1) Company (nó da pessoa jurídica abstrata)
    out.companies.push({
      cnpj: raiz,
      razaoSocial: data.razao_social,
      situacao: data.descricao_situacao_cadastral,
      dataAbertura: data.data_inicio_atividade,
      capitalSocial: data.capital_social,
      naturezaJuridica: `${data.codigo_natureza_juridica}`,
    });

    // 2) Establishment (matriz ou filial específica)
    out.establishments.push({
      company: raiz,
      estab: {
        cnpjCompleto: data.cnpj,
        tipo: data.identificador_matriz_filial === 1 ? 'MATRIZ' : 'FILIAL',
        dataInicio: data.data_inicio_atividade,
      },
    });

    // 3) Endereço do estabelecimento
    const cep = (data.cep ?? '').replace(/\D/g, '');
    const cepFmt = cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : data.cep ?? '';
    out.estabAddresses.push({
      estab: data.cnpj,
      tipo: 'SEDE',
      address: {
        cep: cepFmt,
        numero: data.numero ?? 'S/N',
        complemento: data.complemento ?? '',
        logradouro: this.upper(
          `${data.descricao_tipo_logradouro ?? ''} ${data.logradouro ?? ''}`.trim(),
        ),
        municipio: this.upper(data.municipio ?? ''),
        uf: (data.uf ?? '').toUpperCase(),
      },
    });

    // 4) CNAE principal
    if (data.cnae_fiscal) {
      out.cnaes.push({
        estab: data.cnpj,
        cnae: {
          codigo: this.formatCnae(data.cnae_fiscal),
          descricao: data.cnae_fiscal_descricao ?? '',
          principal: true,
        },
      });
    }

    // 5) CNAEs secundários
    for (const sec of data.cnaes_secundarios ?? []) {
      if (!sec.codigo) continue;
      out.cnaes.push({
        estab: data.cnpj,
        cnae: {
          codigo: this.formatCnae(sec.codigo),
          descricao: sec.descricao ?? '',
          principal: false,
        },
      });
    }

    // 6) Quadro de sócios (QSA) — gera Person + IS_PARTNER_OF
    for (const socio of data.qsa ?? []) {
      const isPessoaFisica = socio.identificador_de_socio === 2;

      if (isPessoaFisica && socio.cnpj_cpf_do_socio) {
        const cpfMascarado = this.normalizeCpfMask(socio.cnpj_cpf_do_socio);
        out.persons.push({
          cpfMascarado,
          nome: socio.nome_socio,
          classificacao: 'NATURAL',
        });
        out.partnerships.push({
          fromCpfOrCnpj: cpfMascarado,
          toCnpj: raiz,
          rel: {
            qualificacao: `Q${socio.codigo_qualificacao_socio}`,
            percentualCapital: Number(socio.percentual_capital_social ?? 0),
            dataEntrada: socio.data_entrada_sociedade,
          },
        });
      } else if (!isPessoaFisica && socio.cnpj_cpf_do_socio) {
        // Sócio pessoa jurídica — gera Company stub + IS_PARTNER_OF
        const cnpjSocio = this.onlyDigits(socio.cnpj_cpf_do_socio).padStart(14, '0');
        const raizSocio = cnpjSocio.slice(0, 8);
        out.companies.push({
          cnpj: raizSocio,
          razaoSocial: socio.nome_socio,
          situacao: 'DESCONHECIDA', // não vem no QSA; precisa de nova consulta
        });
        out.partnerships.push({
          fromCpfOrCnpj: raizSocio,
          toCnpj: raiz,
          rel: {
            qualificacao: `Q${socio.codigo_qualificacao_socio}`,
            percentualCapital: Number(socio.percentual_capital_social ?? 0),
            dataEntrada: socio.data_entrada_sociedade,
          },
        });
      }
    }
  }

  /**
   * BrasilAPI já retorna o CPF parcialmente mascarado (***NNNNNNNN**).
   * Padroniza para o formato canônico ***.NNN.NNN-**.
   */
  private normalizeCpfMask(s: string): string {
    const visible = s.replace(/\D/g, '');
    if (visible.length === 11) {
      return `***.${visible.slice(3, 6)}.${visible.slice(6, 9)}-**`;
    }
    // 8 dígitos centrais já mascarados pela BrasilAPI
    if (visible.length === 8) {
      return `***.${visible.slice(0, 3)}.${visible.slice(3, 6)}-**`;
    }
    return s; // já no formato esperado
  }

  /** 6201501 -> "6201-5/01" (formato CNAE canônico). */
  private formatCnae(codigo: number | string): string {
    const d = `${codigo}`.padStart(7, '0');
    return `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5, 7)}`;
  }

  private upper(s: string): string {
    return (s ?? '').toUpperCase().trim();
  }
}

/* ----------- Tipagem do payload da BrasilAPI ----------- */
/** https://brasilapi.com.br/docs#tag/CNPJ */
interface BrasilApiCnpjResponse {
  cnpj: string;
  identificador_matriz_filial: number;
  descricao_matriz_filial: string;
  razao_social: string;
  nome_fantasia: string | null;
  situacao_cadastral: number;
  descricao_situacao_cadastral: string;
  data_situacao_cadastral: string;
  motivo_situacao_cadastral: number;
  codigo_natureza_juridica: number;
  data_inicio_atividade: string;
  cnae_fiscal: number;
  cnae_fiscal_descricao: string;
  cnaes_secundarios?: { codigo: number; descricao: string }[];
  descricao_tipo_logradouro?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string | null;
  bairro?: string;
  cep?: string;
  uf?: string;
  municipio?: string;
  capital_social: number;
  qsa?: QsaItem[];
}

interface QsaItem {
  identificador_de_socio: number; // 1=PJ, 2=PF, 3=estrangeiro
  nome_socio: string;
  cnpj_cpf_do_socio: string;
  codigo_qualificacao_socio: number;
  percentual_capital_social: number;
  data_entrada_sociedade: string;
}

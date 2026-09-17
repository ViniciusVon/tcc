import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { BaseConnector } from '../base.connector';
import { ConsultaInput } from '../connector.interface';
import { ConnectorResult } from '../../graph/dto/connector-result.dto';

/**
 * Base comum aos cadastros de sanções servidos pelo Portal da Transparência.
 *
 * Discussão arquitetural (Seção 2.2.1 do TCC):
 *   O Portal da Transparência é o veículo de transporte; CEIS e CNEP são as
 *   fontes semânticas, cada uma com sua própria política de TTL. Pelo mesmo
 *   princípio já adotado no conector da Receita — onde `source` registra a
 *   Receita Federal, e não a BrasilAPI que a espelha — cada cadastro é um
 *   conector próprio, com `source = 'CEIS'` ou `'CNEP'`. É isso que faz as
 *   chaves 'Sanction:CEIS' e 'Sanction:CNEP' do arquivo de TTL granular
 *   serem efetivamente alcançadas.
 *
 * Os dois endpoints têm payload idêntico, variando apenas o caminho; a
 * subclasse define `source`, `description` e `endpoint`.
 */
export abstract class PortalTransparenciaConnector extends BaseConnector {
  /** Caminho do cadastro sob PT_BASE_URL. Ex.: 'ceis', 'cnep'. */
  protected abstract readonly endpoint: string;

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
        this.http.get<PortalSancaoItem[]>(`${baseUrl}/${this.endpoint}`, {
          headers: { 'chave-api-dados': apiKey },
          // O filtro é `codigoSancionado`. O `cnpjSancionado` que parecia
          // natural é silenciosamente ignorado pela API: ela responde 200
          // com a primeira página do cadastro inteiro, o que fazia a
          // consulta ingerir sanções de empresas não consultadas.
          params: { codigoSancionado: cnpj, pagina: 1 },
        }),
      );

      for (const item of resp.data ?? []) {
        this.map(item, cnpj, result);
      }

      this.logger.log(
        `${this.source}: ${result.sanctions.length} sanções para cnpj=${cnpj}`,
      );
    } catch (err) {
      this.logger.error(`${this.source} falhou: ${(err as Error).message}`);
    }

    return result;
  }

  /** Traduz um item do cadastro para o ConnectorResult unificado. */
  private map(item: PortalSancaoItem, cnpjConsultado: string, out: ConnectorResult): void {
    const orgao = item.orgaoSancionador?.nome ?? '';
    const dataInicio = this.toIsoDate(this.limpar(item.dataInicioSancao));
    const dataFim = this.toIsoDate(this.limpar(item.dataFimSancao));
    const fundamento = this.fundamento(item);

    // Identidade da entidade sancionada, preferindo o que a própria fonte
    // declara; o CNPJ consultado é apenas o último recurso.
    const cnpjSancionado = this.onlyDigits(
      item.pessoa?.cnpjFormatado || item.sancionado?.codigoFormatado || '',
    );
    const cpfSancionado = this.onlyDigits(item.pessoa?.cpfFormatado || '');
    const nome = item.pessoa?.nome ?? item.sancionado?.nome ?? '';

    let entityKey: string;
    let entityLabel: 'Company' | 'Person';
    if (cnpjSancionado.length === 14) {
      entityKey = cnpjSancionado.slice(0, 8);
      entityLabel = 'Company';
    } else if (cpfSancionado.length === 11) {
      entityKey = this.maskCpf(cpfSancionado);
      entityLabel = 'Person';
    } else {
      entityKey = cnpjConsultado.slice(0, 8);
      entityLabel = 'Company';
    }

    // Identificador estável conforme Quadro 2 do TCC: o CEIS/CNEP não expõe
    // chave própria confiável, então ela é derivada do conteúdo da sanção.
    const id = this.sanctionId(orgao, entityKey, dataInicio, fundamento);

    out.sanctions.push({
      id,
      tipo: item.tipoSancao?.descricaoResumida ?? this.source,
      orgao,
      dataInicio,
      dataFim,
      fundamento,
    });

    out.entitySanctions.push({ entityKey, sanctionId: id, entityLabel, entityName: nome });
  }

  /**
   * SHA-256 sobre (orgao, entidade sancionada, dataInicio, fundamento),
   * conforme especificado na subseção 2.2.1 do TCC.
   */
  private sanctionId(
    orgao: string,
    entidade: string,
    dataInicio?: string,
    fundamento?: string,
  ): string {
    return createHash('sha256')
      .update([orgao, entidade, dataInicio ?? '', fundamento ?? ''].join('|'))
      .digest('hex');
  }

  /**
   * A fundamentação vem como lista de dispositivos legais; consolidamos em
   * texto único para caber na propriedade `fundamento` do nó Sanction.
   */
  private fundamento(item: PortalSancaoItem): string | undefined {
    const partes = (item.fundamentacao ?? [])
      .map((f) => f.descricao || f.codigo || '')
      .map((s) => s.trim())
      .filter(Boolean);
    return partes.length > 0 ? partes.join(' | ') : undefined;
  }

  /** O Portal usa a string "Sem informação" no lugar de campo vazio. */
  private limpar(valor?: string): string | undefined {
    if (!valor) return undefined;
    const s = valor.trim();
    return s === '' || /^sem informa/i.test(s) ? undefined : s;
  }
}

/* ----------- Tipagem do payload (CEIS e CNEP compartilham o formato) ----------- */
/** https://api.portaldatransparencia.gov.br/swagger-ui/index.html */
interface PortalSancaoItem {
  id?: number;
  numeroProcesso?: string;
  dataInicioSancao?: string;
  dataFimSancao?: string;
  tipoSancao?: { descricaoResumida?: string; descricaoPortal?: string };
  orgaoSancionador?: { nome?: string; siglaUf?: string; poder?: string; esfera?: string };
  fundamentacao?: { codigo?: string; descricao?: string }[];
  sancionado?: { nome?: string; codigoFormatado?: string };
  pessoa?: {
    nome?: string;
    cnpjFormatado?: string;
    cpfFormatado?: string;
    razaoSocialReceita?: string;
    tipo?: string;
  };
}

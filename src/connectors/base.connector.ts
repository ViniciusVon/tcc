import { Logger } from '@nestjs/common';
import { Connector, ConsultaInput } from './connector.interface';
import { ConnectorResult, emptyResult } from '../graph/dto/connector-result.dto';

/**
 * Classe-base com utilitários comuns: logging, criação de result vazio,
 * mascaramento de CPF e parsing seguro de respostas HTTP.
 */
export abstract class BaseConnector implements Connector {
  abstract readonly source: string;
  abstract readonly description: string;
  protected readonly logger: Logger;

  constructor() {
    this.logger = new Logger(this.constructor.name);
  }

  abstract execute(input: ConsultaInput): Promise<ConnectorResult>;

  protected emptyResult(): ConnectorResult {
    return emptyResult(this.source);
  }

  protected maskCpf(cpfRaw: string): string {
    const d = cpfRaw.replace(/\D/g, '').padStart(11, '0');
    return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  }

  protected onlyDigits(s: string): string {
    return s.replace(/\D/g, '');
  }

  /**
   * Normaliza data para ISO-8601 (yyyy-MM-dd), único formato aceito pela
   * função date() do Cypher e contrato declarado nos DTOs.
   *
   * Aceita o dd/MM/yyyy que o Portal da Transparência devolve e deixa
   * passar o que já vier em ISO (BrasilAPI). Formato irreconhecível vira
   * undefined em vez de derrubar a query: o PersistenceService grava via
   * coalesce(), então o valor já existente no nó é preservado.
   */
  protected toIsoDate(value?: string | null): string | undefined {
    if (!value) return undefined;
    const s = value.trim();

    const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (br) {
      const [, dd, mm, yyyy] = br;
      return `${yyyy}-${mm}-${dd}`;
    }

    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

    this.logger.warn(`Data em formato não reconhecido, ignorada: "${s}"`);
    return undefined;
  }
}

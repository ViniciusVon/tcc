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
}

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Tabela de TTL granular por (label, source).
 * Os defaults estão alinhados à Seção 2.3 do TCC e podem ser
 * sobrepostos por variáveis de ambiente TTL_<LABEL>_<SOURCE>.
 */
@Injectable()
export class TtlConfigService {
  private readonly logger = new Logger(TtlConfigService.name);

  private readonly defaults: Record<string, number> = {
    'Company:RECEITA_FEDERAL': 30 * 24 * 3600,
    'Establishment:RECEITA_FEDERAL': 30 * 24 * 3600,
    'CNAE:RECEITA_FEDERAL': 30 * 24 * 3600,
    'Person:RECEITA_FEDERAL': 30 * 24 * 3600,
    'Address:RECEITA_FEDERAL': 90 * 24 * 3600,
    'Address:PORTAL_TRANSPARENCIA': 90 * 24 * 3600,
    'Partnership:RECEITA_FEDERAL': 30 * 24 * 3600,
    'Sanction:CEIS': 7 * 24 * 3600,
    'Sanction:CNEP': 7 * 24 * 3600,

    // Entidade sancionada criada como stub por CEIS/CNEP quando ainda não
    // foi vista pela Receita. Acompanha o TTL da sanção que a originou.
    'Company:CEIS': 7 * 24 * 3600,
    'Company:CNEP': 7 * 24 * 3600,
    'Person:CEIS': 7 * 24 * 3600,
    'Person:CNEP': 7 * 24 * 3600,
    'Process:PORTAL_TRANSPARENCIA': 14 * 24 * 3600,

    // Validade do registro de ingestão (:FetchLog) consultado pelo
    // CacheService. Espelha o TTL do dado primário de cada fonte: enquanto
    // o dado da fonte vale, a pergunta a ela não precisa ser repetida.
    'Fetch:RECEITA_FEDERAL': 30 * 24 * 3600,
    'Fetch:CEIS': 7 * 24 * 3600,
    'Fetch:CNEP': 7 * 24 * 3600,
  };

  private readonly fallback = 7 * 24 * 3600;

  constructor(private readonly config: ConfigService) {}

  /** TTL em segundos. */
  for(label: string, source: string): number {
    const key = `${label}:${source}`;
    const envKey = `TTL_${label.toUpperCase()}_${source}`;
    const fromEnv = this.config.get<string>(envKey);
    if (fromEnv) {
      const n = Number(fromEnv);
      if (!Number.isNaN(n) && n > 0) return n;
    }
    const def = this.defaults[key];
    if (def) return def;
    this.logger.warn(`No TTL configured for ${key}; using fallback ${this.fallback}s`);
    return this.fallback;
  }
}

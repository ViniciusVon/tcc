export interface ConsultaResultDto {
  cnpj?: string;
  cpfMascarado?: string;
  /** Fontes efetivamente chamadas via rede nesta consulta (cache miss). */
  fontesConsultadas: string[];
  /** Fontes atendidas pelo grafo, sem requisição externa (cache hit). */
  fontesEmCache: string[];
  /** Requisições externas dispensadas — métrica da etapa (v) do TCC. */
  chamadasEvitadas: number;
  totaisPersistidos: Record<string, number>;
  scoreRelacional?: number;
  evidencias?: { sancao: string; distancia: number }[];
}

export interface ConsultaResultDto {
  cnpj?: string;
  cpfMascarado?: string;
  fontesConsultadas: string[];
  totaisPersistidos: Record<string, number>;
  scoreRelacional?: number;
  evidencias?: { sancao: string; distancia: number }[];
}

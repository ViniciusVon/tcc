export interface SanctionDto {
  id: string;
  tipo: string;
  orgao: string;
  dataInicio?: string;
  dataFim?: string;
  fundamento?: string;
}

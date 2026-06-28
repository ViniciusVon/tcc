export type ProcessRole =
  | 'IS_PLAINTIFF_IN'
  | 'IS_DEFENDANT_IN'
  | 'IS_INTERESTED_PARTY_IN'
  | 'IS_EXECUTED_IN';

export interface ProcessDto {
  numero: string;
  tipo?: string;
  vara?: string;
  status?: string;
  dataDistribuicao?: string;
}

export interface CompanyDto {
  cnpj: string;             // 8 dígitos (raiz)
  razaoSocial: string;
  situacao: string;
  dataAbertura?: string;    // ISO date
  capitalSocial?: number;
  naturezaJuridica?: string;
}

export interface EstablishmentDto {
  cnpjCompleto: string;     // 14 dígitos
  tipo: 'MATRIZ' | 'FILIAL';
  dataInicio?: string;
}

export interface CnaeDto {
  codigo: string;
  descricao: string;
  principal: boolean;
}

export interface PersonDto {
  cpfMascarado: string;     // ***.NNN.NNN-**
  nome: string;
  classificacao: 'NATURAL' | 'PEP' | 'OUTRO';
}

import { IsOptional, IsString, Matches, ValidateIf } from 'class-validator';

export class ConsultarDto {
  /** CNPJ (8 ou 14 dígitos, com ou sem máscara). */
  @ValidateIf((o) => !o.cpf)
  @IsString()
  @Matches(/^[\d./-]{8,18}$/, { message: 'cnpj inválido' })
  cnpj?: string;

  /** CPF cru — será mascarado pelo gateway antes de qualquer persistência. */
  @ValidateIf((o) => !o.cnpj)
  @IsString()
  @Matches(/^[\d.-]{11,14}$/, { message: 'cpf inválido' })
  cpf?: string;

  @IsOptional()
  @IsString({ each: true })
  fontes?: string[];
}

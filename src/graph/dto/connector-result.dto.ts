import { CompanyDto, EstablishmentDto, CnaeDto } from './company.dto';
import { PersonDto } from './person.dto';
import { AddressDto } from './address.dto';
import { SanctionDto } from './sanction.dto';
import { ProcessDto, ProcessRole } from './process.dto';
import { PartnershipDto } from './partnership.dto';

/**
 * Resultado normalizado retornado por qualquer conector.
 * O orquestrador empilha os resultados de vários conectores e o
 * PersistenceService grava tudo no grafo em uma transação.
 */
export interface ConnectorResult {
  source: string;                              // ex: 'RECEITA_FEDERAL'
  companies: CompanyDto[];
  establishments: { company: string; estab: EstablishmentDto }[];
  cnaes: { estab: string; cnae: CnaeDto }[];
  persons: PersonDto[];
  addresses: AddressDto[];
  estabAddresses: { estab: string; address: AddressDto; tipo: string }[];
  residences: { person: string; address: AddressDto }[];
  partnerships: {
    fromCpfOrCnpj: string;
    toCnpj: string;
    rel: PartnershipDto;
  }[];
  sanctions: SanctionDto[];
  /**
   * Vínculo entidade→sanção. `entityLabel` e `entityName` permitem que o
   * PersistenceService crie a entidade sancionada caso ela ainda não exista
   * no grafo — situação normal quando a consulta passou por CEIS/CNEP mas
   * não pela Receita, ou quando a sanção é de CPF. Sem isso o MATCH falha
   * silenciosamente e a aresta HAS_SANCTION nunca chega a ser criada.
   */
  entitySanctions: {
    entityKey: string;
    sanctionId: string;
    entityLabel?: 'Company' | 'Person';
    entityName?: string;
  }[];
  processes: ProcessDto[];
  entityProcesses: { entityKey: string; processNumero: string; role: ProcessRole }[];
}

export const emptyResult = (source: string): ConnectorResult => ({
  source,
  companies: [],
  establishments: [],
  cnaes: [],
  persons: [],
  addresses: [],
  estabAddresses: [],
  residences: [],
  partnerships: [],
  sanctions: [],
  entitySanctions: [],
  processes: [],
  entityProcesses: [],
});

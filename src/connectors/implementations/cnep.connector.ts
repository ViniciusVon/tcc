import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { PortalTransparenciaConnector } from './portal-transparencia.connector';

/**
 * CNEP — Cadastro Nacional de Empresas Punidas (Lei nº 12.846/2013).
 * Endpoint: GET /api-de-dados/cnep?cnpjSancionado={cnpj}&pagina=1
 */
@Injectable()
export class CnepConnector extends PortalTransparenciaConnector {
  readonly source = 'CNEP';
  readonly description = 'Cadastro Nacional de Empresas Punidas (Portal da Transparência)';
  protected readonly endpoint = 'cnep';

  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
}

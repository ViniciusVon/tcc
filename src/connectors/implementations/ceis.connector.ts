import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { PortalTransparenciaConnector } from './portal-transparencia.connector';

/**
 * CEIS — Cadastro de Empresas Inidôneas e Suspensas.
 * Endpoint: GET /api-de-dados/ceis?cnpjSancionado={cnpj}&pagina=1
 */
@Injectable()
export class CeisConnector extends PortalTransparenciaConnector {
  readonly source = 'CEIS';
  readonly description = 'Cadastro de Empresas Inidôneas e Suspensas (Portal da Transparência)';
  protected readonly endpoint = 'ceis';

  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
}

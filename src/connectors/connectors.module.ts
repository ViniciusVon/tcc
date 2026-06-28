import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TtlConfigService } from './ttl.config';
import { ConnectorRegistry } from './connector.registry';
import { PortalTransparenciaConnector } from './implementations/portal-transparencia.connector';
import { ReceitaFederalConnector } from './implementations/receita-federal.connector';

@Module({
  imports: [HttpModule.register({ timeout: 10_000, maxRedirects: 3 })],
  providers: [
    TtlConfigService,
    PortalTransparenciaConnector,
    ReceitaFederalConnector,
    ConnectorRegistry,
  ],
  exports: [TtlConfigService, ConnectorRegistry],
})
export class ConnectorsModule {}

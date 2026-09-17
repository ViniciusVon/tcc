import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { TtlConfigService } from './ttl.config';
import { ConnectorRegistry } from './connector.registry';
import { CeisConnector } from './implementations/ceis.connector';
import { CnepConnector } from './implementations/cnep.connector';
import { ReceitaFederalConnector } from './implementations/receita-federal.connector';

@Module({
  imports: [
    // O Portal da Transparência responde de forma irregular: medições diretas
    // do endpoint /ceis alternaram entre 0,4s e 10,1s para a mesma consulta.
    // Os 10s originais caíam bem em cima dessa faixa e transformavam lentidão
    // do provedor em falha da consulta. HTTP_TIMEOUT_MS permite ajustar sem
    // recompilar quando a fonte estiver especialmente degradada.
    HttpModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        timeout: Number(config.get<string>('HTTP_TIMEOUT_MS', '30000')),
        maxRedirects: 3,
      }),
    }),
  ],
  providers: [
    TtlConfigService,
    ReceitaFederalConnector,
    CeisConnector,
    CnepConnector,
    ConnectorRegistry,
  ],
  exports: [TtlConfigService, ConnectorRegistry],
})
export class ConnectorsModule {}

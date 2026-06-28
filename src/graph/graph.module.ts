import { Module } from '@nestjs/common';
import { SchemaService } from './schema.service';
import { PersistenceService } from './persistence.service';
import { TtlExpiryService } from './ttl-expiry.service';
import { ConnectorsModule } from '../connectors/connectors.module';

@Module({
  imports: [ConnectorsModule],   // expõe TtlConfigService p/ PersistenceService
  providers: [SchemaService, PersistenceService, TtlExpiryService],
  exports: [PersistenceService, TtlExpiryService],
})
export class GraphModule {}

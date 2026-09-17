import { Module } from '@nestjs/common';
import { MigrationService } from './migration.service';
import { PersistenceService } from './persistence.service';
import { TtlExpiryService } from './ttl-expiry.service';
import { CacheService } from './cache.service';
import { ConnectorsModule } from '../connectors/connectors.module';

@Module({
  imports: [ConnectorsModule],   // expõe TtlConfigService p/ PersistenceService
  providers: [MigrationService, PersistenceService, TtlExpiryService, CacheService],
  exports: [PersistenceService, TtlExpiryService, CacheService],
})
export class GraphModule {}

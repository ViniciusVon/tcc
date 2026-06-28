import { DynamicModule, Global, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import neo4j, { Driver } from 'neo4j-driver';
import { NEO4J_DRIVER } from './neo4j.constants';
import { Neo4jService } from './neo4j.service';

@Global()
@Module({})
export class Neo4jModule implements OnApplicationShutdown {
  private readonly logger = new Logger(Neo4jModule.name);

  static forRoot(): DynamicModule {
    return {
      module: Neo4jModule,
      providers: [
        {
          provide: NEO4J_DRIVER,
          inject: [ConfigService],
          useFactory: async (config: ConfigService): Promise<Driver> => {
            const uri = config.getOrThrow<string>('NEO4J_URI');
            const user = config.getOrThrow<string>('NEO4J_USERNAME');
            const pass = config.getOrThrow<string>('NEO4J_PASSWORD');
            const driver = neo4j.driver(uri, neo4j.auth.basic(user, pass), {
              disableLosslessIntegers: true,
            });
            await driver.verifyConnectivity();
            return driver;
          },
        },
        Neo4jService,
      ],
      exports: [NEO4J_DRIVER, Neo4jService],
    };
  }

  constructor(private readonly neo4jService: Neo4jService) {}

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.log(`Closing Neo4j driver (signal=${signal})`);
    await this.neo4jService.close();
  }
}

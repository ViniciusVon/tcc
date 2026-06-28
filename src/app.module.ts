import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';

import { Neo4jModule } from './neo4j/neo4j.module';
import { GraphModule } from './graph/graph.module';
import { ConnectorsModule } from './connectors/connectors.module';
import { OrchestratorModule } from './orchestrator/orchestrator.module';
import { ScoringModule } from './scoring/scoring.module';
import { ApiModule } from './api/api.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    Neo4jModule.forRoot(),
    GraphModule,
    ConnectorsModule,
    OrchestratorModule,
    ScoringModule,
    ApiModule,
  ],
})
export class AppModule {}

import { Module } from '@nestjs/common';
import { ConnectorsModule } from '../connectors/connectors.module';
import { GraphModule } from '../graph/graph.module';
import { ScoringModule } from '../scoring/scoring.module';
import { OrchestratorService } from './orchestrator.service';

@Module({
  imports: [ConnectorsModule, GraphModule, ScoringModule],
  providers: [OrchestratorService],
  exports: [OrchestratorService],
})
export class OrchestratorModule {}

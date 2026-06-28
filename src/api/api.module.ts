import { Module } from '@nestjs/common';
import { OrchestratorModule } from '../orchestrator/orchestrator.module';
import { ConnectorsModule } from '../connectors/connectors.module';
import { GraphModule } from '../graph/graph.module';
import { ConsultaController } from './consulta.controller';

@Module({
  imports: [OrchestratorModule, ConnectorsModule, GraphModule],
  controllers: [ConsultaController],
})
export class ApiModule {}

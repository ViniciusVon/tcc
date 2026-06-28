import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { OrchestratorService } from '../orchestrator/orchestrator.service';
import { ConnectorRegistry } from '../connectors/connector.registry';
import { TtlExpiryService } from '../graph/ttl-expiry.service';
import { ConsultarDto } from './dto/consultar.dto';

@Controller('api/v1')
export class ConsultaController {
  constructor(
    private readonly orchestrator: OrchestratorService,
    private readonly registry: ConnectorRegistry,
    private readonly ttl: TtlExpiryService,
  ) {}

  @Get('connectors')
  listConnectors() {
    return { connectors: this.registry.list() };
  }

  @Post('consultas')
  @HttpCode(200)
  async consultar(@Body() body: ConsultarDto) {
    const input = body.cpf
      ? { cpfMascarado: this.mask(body.cpf) }
      : { cnpj: body.cnpj?.replace(/\D/g, '') };
    return this.orchestrator.consultar(input);
  }

  @Post('admin/ttl-expiry')
  @HttpCode(200)
  runTtl() {
    return this.ttl.runOnce();
  }

  private mask(cpfRaw: string): string {
    const d = cpfRaw.replace(/\D/g, '').padStart(11, '0');
    return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  }
}

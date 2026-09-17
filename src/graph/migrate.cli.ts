import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from '../app.module';
import { MigrationService } from './migration.service';

/**
 * Aplica as migrations sem subir o servidor HTTP (`npm run migrate`).
 *
 * Útil para rodar o DDL em um passo separado do deploy, ou quando a
 * aplicação sobe com MIGRATIONS_AUTO_RUN=false.
 */
async function bootstrap(): Promise<void> {
  const logger = new Logger('migrate');
  // Evita que o hook de bootstrap rode as migrations antes da chamada
  // explícita abaixo, o que duplicaria o log sem duplicar a escrita.
  process.env.MIGRATIONS_AUTO_RUN = 'false';

  const app = await NestFactory.createApplicationContext(AppModule);
  try {
    const { applied, skipped } = await app.get(MigrationService).run();
    logger.log(`Concluído: ${applied.length} aplicada(s), ${skipped} já existente(s)`);
  } catch (err) {
    logger.error((err as Error).message);
    await app.close();
    process.exit(1);
  }
  await app.close();
}

bootstrap();

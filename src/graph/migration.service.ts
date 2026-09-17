import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Neo4jService } from '../neo4j/neo4j.service';

interface MigrationFile {
  name: string;
  checksum: string;
  statements: string[];
}

interface AppliedRow {
  name: string;
  checksum: string;
}

/**
 * Aplica o DDL Cypher como migrations versionadas.
 *
 * Substitui o antigo SchemaService, que mantinha as constraints em arrays no
 * código: ali o esquema tinha duas fontes de verdade (o código e o banco já
 * criado) e nenhum registro de o que havia sido aplicado. Aqui cada arquivo
 * roda uma única vez, na ordem do nome, e fica registrado em nós :Migration.
 *
 * O checksum protege contra a falha silenciosa mais comum do padrão: editar
 * uma migration já aplicada. O arquivo novo nunca rodaria, e o banco ficaria
 * divergente do repositório sem nenhum sinal — por isso a divergência aborta
 * a inicialização em vez de apenas avisar.
 */
@Injectable()
export class MigrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MigrationService.name);

  constructor(
    private readonly neo4j: Neo4jService,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>('MIGRATIONS_AUTO_RUN', 'true') === 'false') {
      this.logger.log('MIGRATIONS_AUTO_RUN=false — migrations não aplicadas no boot');
      return;
    }
    await this.run();
  }

  async run(): Promise<{ applied: string[]; skipped: number }> {
    const dir = this.migrationsDir();
    const files = this.load(dir);
    this.logger.log(`Migrations em ${dir}: ${files.length} arquivo(s)`);

    // Pré-requisito do próprio controle de versão, fora das migrations para
    // não depender de si mesmo.
    await this.neo4j.runRaw(
      `CREATE CONSTRAINT migration_name IF NOT EXISTS
       FOR (m:Migration) REQUIRE m.name IS UNIQUE`,
    );

    const applied = await this.neo4j.read<AppliedRow>(
      `MATCH (m:Migration) RETURN m.name AS name, m.checksum AS checksum`,
    );
    const byName = new Map(applied.map((r) => [r.name, r.checksum]));

    const executadas: string[] = [];
    let puladas = 0;

    for (const file of files) {
      const anterior = byName.get(file.name);

      if (anterior !== undefined) {
        if (anterior !== file.checksum) {
          throw new Error(
            `Migration "${file.name}" foi alterada depois de aplicada ` +
            `(checksum ${anterior.slice(0, 12)} no banco, ${file.checksum.slice(0, 12)} no arquivo). ` +
            `Migration aplicada é imutável: crie um novo arquivo com a alteração.`,
          );
        }
        puladas++;
        continue;
      }

      this.logger.log(`Aplicando ${file.name} (${file.statements.length} comando(s))...`);
      const inicio = Date.now();

      // Cada comando vai em transação implícita: o Neo4j não permite misturar
      // comandos de esquema e de dados na mesma transação, e CREATE
      // CONSTRAINT é auto-commit por natureza. A consequência assumida é que
      // uma migration com vários comandos não é atômica — daí a preferência
      // por arquivos pequenos e idempotentes (IF NOT EXISTS).
      for (const stmt of file.statements) {
        await this.neo4j.runRaw(stmt);
      }

      await this.neo4j.write(
        `MERGE (m:Migration {name: $name})
         SET m.checksum = $checksum,
             m.appliedAt = datetime(),
             m.durationMs = $durationMs,
             m.statements = $statements`,
        {
          name: file.name,
          checksum: file.checksum,
          durationMs: Date.now() - inicio,
          statements: file.statements.length,
        },
      );

      executadas.push(file.name);
    }

    this.logger.log(
      executadas.length > 0
        ? `Migrations aplicadas: ${executadas.join(', ')} (${puladas} já estavam no banco)`
        : `Banco já está na versão mais recente (${puladas} migration(s) aplicada(s))`,
    );

    return { applied: executadas, skipped: puladas };
  }

  /** Raiz das migrations: ./migrations, ou MIGRATIONS_PATH quando definido. */
  private migrationsDir(): string {
    const configurado = this.config.get<string>('MIGRATIONS_PATH', 'migrations');
    return isAbsolute(configurado) ? configurado : resolve(process.cwd(), configurado);
  }

  private load(dir: string): MigrationFile[] {
    let nomes: string[];
    try {
      nomes = readdirSync(dir).filter((f) => f.endsWith('.cypher')).sort();
    } catch {
      throw new Error(
        `Diretório de migrations não encontrado: ${dir}. ` +
        `Defina MIGRATIONS_PATH ou rode a partir da raiz do projeto.`,
      );
    }

    return nomes.map((name) => {
      const bruto = readFileSync(join(dir, name), 'utf8');
      return {
        name,
        // Checksum sobre o conteúdo bruto: qualquer edição, inclusive em
        // comentário, invalida — o objetivo é detectar divergência, não
        // julgar o que é semanticamente relevante.
        checksum: createHash('sha256').update(bruto).digest('hex'),
        statements: this.split(bruto),
      };
    });
  }

  /**
   * Separa os comandos por ";".
   *
   * Comentários de linha ("//") são removidos antes, para que um ";" dentro
   * deles não corte um comando ao meio. Não trata ";" dentro de literal de
   * string — limitação aceitável para DDL, que não tem nenhum.
   */
  private split(conteudo: string): string[] {
    return conteudo
      .split(/\r?\n/)
      .map((linha) => linha.replace(/\/\/.*$/, ''))
      .join('\n')
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }
}

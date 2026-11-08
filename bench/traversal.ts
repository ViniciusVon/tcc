import { Driver } from 'neo4j-driver';
import {
  criarDriver, cronometrar, estatisticas, salvarCsv, num, imprimirTabela,
} from './lib/bench';
import { semear, censo, limpar, PADRAO } from './seed';

/**
 * Experimento principal (etapa v do TCC): custo da travessia multi-hop.
 *
 * Testa a afirmacao da subsecao 2.1.2 — sob adjacencia livre de indice o
 * custo acompanha a profundidade da consulta, nao o tamanho da base. A
 * medicao e uma grade: variando a profundidade com o tamanho fixo o custo
 * deve crescer; variando o tamanho com a profundidade fixa deve ficar
 * estavel.
 *
 * Tres cuidados metodologicos, todos aprendidos com uma primeira versao
 * que produziu o resultado invertido (profundidade 4 mais rapida que 1):
 *
 *   1. Aquecimento global antes da grade. A JVM compila o plano e aquece o
 *      page cache nas primeiras consultas; sem isso a primeira celula
 *      medida absorve esse custo e a leitura fica ao contrario.
 *   2. Ordem de medicao embaralhada, para que qualquer deriva residual se
 *      distribua entre as celulas em vez de se concentrar na primeira.
 *   3. Alem do relogio do cliente, mede-se o tempo do servidor e o numero
 *      de acessos a banco (dbHits). A ida e volta ao servidor custa cerca
 *      de 2ms e mascara completamente uma travessia de microssegundos; o
 *      dbHits e imune a isso e e a evidencia direta do trabalho do motor.
 */

const TAMANHOS = [1_000, 10_000, 50_000];
const PROFUNDIDADES = [1, 2, 3, 4];
const ITERACOES = 120;
const AQUECIMENTO = 40;

function sorteador(semente: number): () => number {
  let s = semente >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

const consulta = (profundidade: number): string => `
  MATCH (alvo:Company {cnpj: $cnpj})
  OPTIONAL MATCH path = (alvo)-[*1..${profundidade}]-(s:Sanction)
  WITH s, min(length(path)) AS d
  WHERE s IS NOT NULL
  RETURN s.tipo + ' (' + s.id + ')' AS sancao, d AS distancia
  ORDER BY distancia ASC
`;

interface PlanoPerfilado {
  dbHits?: number;
  children?: PlanoPerfilado[];
}

/** O dbHits do plano e por operador; o custo da consulta e a soma da arvore. */
function somarDbHits(plano: PlanoPerfilado | undefined): number {
  if (!plano) return 0;
  return (
    (plano.dbHits ?? 0) +
    (plano.children ?? []).reduce((s, f) => s + somarDbHits(f), 0)
  );
}

interface Medicao {
  empresas: number;
  nos: number;
  arestas: number;
  profundidade: number;
  n: number;
  cliente_media_ms: number;
  cliente_p95_ms: number;
  servidor_media_ms: number;
  servidor_p95_ms: number;
  db_hits: number;
  sancoes_media: number;
}

async function medir(
  driver: Driver,
  empresas: number,
  profundidade: number,
  totais: { nos: number; arestas: number },
): Promise<Medicao> {
  const cypher = consulta(profundidade);
  const sortear = sorteador(42 + profundidade);
  const alvo = (): string =>
    '99' + String(Math.floor(sortear() * empresas)).padStart(6, '0');

  const s = driver.session({ defaultAccessMode: 'READ' });
  try {
    const cliente: number[] = [];
    const servidor: number[] = [];
    let achadas = 0;

    for (let i = 0; i < ITERACOES; i++) {
      const [r, ms] = await cronometrar(() => s.run(cypher, { cnpj: alvo() }));
      cliente.push(ms);
      // resultAvailableAfter: planejamento e execucao ate a primeira linha.
      // resultConsumedAfter: streaming do restante. A soma e o tempo gasto
      // dentro do servidor, sem a ida e volta pela rede.
      servidor.push(
        Number(r.summary.resultAvailableAfter) + Number(r.summary.resultConsumedAfter),
      );
      achadas += r.records.length;
    }

    const perfil = await s.run(`PROFILE ${cypher}`, { cnpj: alvo() });
    const dbHits = somarDbHits(perfil.summary.profile as unknown as PlanoPerfilado);

    const c = estatisticas(cliente);
    const sv = estatisticas(servidor);
    return {
      empresas,
      nos: totais.nos,
      arestas: totais.arestas,
      profundidade,
      n: c.n,
      cliente_media_ms: Number(c.media.toFixed(3)),
      cliente_p95_ms: Number(c.p95.toFixed(3)),
      servidor_media_ms: Number(sv.media.toFixed(3)),
      servidor_p95_ms: Number(sv.p95.toFixed(3)),
      db_hits: dbHits,
      sancoes_media: Number((achadas / ITERACOES).toFixed(2)),
    };
  } finally {
    await s.close();
  }
}

async function aquecer(driver: Driver, empresas: number): Promise<void> {
  const s = driver.session({ defaultAccessMode: 'READ' });
  try {
    for (const p of PROFUNDIDADES) {
      const cypher = consulta(p);
      for (let i = 0; i < AQUECIMENTO; i++) {
        await s.run(cypher, {
          cnpj: '99' + String(i % empresas).padStart(6, '0'),
        });
      }
    }
  } finally {
    await s.close();
  }
}

async function main(): Promise<void> {
  const driver = criarDriver();
  const resultados: Medicao[] = [];

  try {
    if (!process.argv.includes('--manter')) {
      console.log('Limpando dados sinteticos anteriores...');
      await limpar(driver);
    }

    for (const empresas of TAMANHOS) {
      console.log(`\n=== base com ${empresas} empresas ===`);
      const [, msSeed] = await cronometrar(() =>
        semear(driver, { ...PADRAO, empresas }),
      );
      const totais = await censo(driver);
      console.log(
        `  semeado em ${num(msSeed / 1000)}s — ${totais.nos} nos, ${totais.arestas} arestas`,
      );

      process.stdout.write('  aquecendo... ');
      await aquecer(driver, empresas);
      console.log('ok');

      // Ordem embaralhada; o CSV e a tabela reordenam na saida.
      const ordem = [...PROFUNDIDADES].sort(() => Math.random() - 0.5);
      for (const profundidade of ordem) {
        const m = await medir(driver, empresas, profundidade, totais);
        resultados.push(m);
        console.log(
          `  ${profundidade} salto(s): servidor=${num(m.servidor_media_ms)}ms ` +
          `cliente=${num(m.cliente_media_ms)}ms dbHits=${m.db_hits} ` +
          `sancoes=${m.sancoes_media}`,
        );
      }
    }

    resultados.sort(
      (a, b) => a.empresas - b.empresas || a.profundidade - b.profundidade,
    );
    salvarCsv(
      'bench/resultados/travessia.csv',
      resultados as unknown as Record<string, unknown>[],
    );

    console.log('\n=== tempo no servidor, media em ms ===');
    imprimirTabela(
      ['profundidade', ...TAMANHOS.map((t) => `${t} empresas`)],
      PROFUNDIDADES.map((p) => [
        `${p} salto(s)`,
        ...TAMANHOS.map((t) => {
          const m = resultados.find((r) => r.empresas === t && r.profundidade === p);
          return m ? `${num(m.servidor_media_ms)} (p95 ${num(m.servidor_p95_ms)})` : '-';
        }),
      ]),
    );

    console.log('\n=== acessos a banco (dbHits) ===');
    imprimirTabela(
      ['profundidade', ...TAMANHOS.map((t) => `${t} empresas`)],
      PROFUNDIDADES.map((p) => [
        `${p} salto(s)`,
        ...TAMANHOS.map((t) => {
          const m = resultados.find((r) => r.empresas === t && r.profundidade === p);
          return m ? String(m.db_hits) : '-';
        }),
      ]),
    );
    console.log(
      '\n  Na vertical o custo deve crescer com a profundidade.\n' +
      '  Na horizontal deve permanecer estavel, ainda que a base cresca 50x.',
    );
  } finally {
    await driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

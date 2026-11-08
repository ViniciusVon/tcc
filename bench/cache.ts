import { Driver } from 'neo4j-driver';
import {
  criarDriver, cronometrar, estatisticas, salvarCsv, lerEnv, num, imprimirTabela,
} from './lib/bench';

/**
 * Experimento de cache em grafo (etapa v do TCC): mede a reducao de
 * requisicoes externas e o efeito em latencia.
 *
 * Diferente do experimento de travessia, este percorre a pilha inteira —
 * HTTP, orquestrador, conectores, persistencia e scoring — porque o que
 * se quer medir e a consulta como o usuario a percebe.
 *
 * Cada CNPJ e consultado duas vezes: a primeira com o registro de ingestao
 * removido, forcando o cache miss; a segunda aproveitando o grafo. A
 * remocao apaga apenas nos :FetchLog, que sao metadados de ingestao — os
 * dados cadastrais permanecem e sao reescritos por MERGE idempotente.
 */

const CNPJS = [
  '02038232000164', // Banco Cooperativo Sicoob
  '00000000000191', // Banco do Brasil
  '33000167000101', // Petrobras
  '60701190000104', // Itau Unibanco
  '33592510000154', // Vale
  '10427965000119', // entidade com sancao no CEIS
  '18202203000126', // entidade com sancao no CNEP
  '04914485000180',
];

const REPETICOES_QUENTE = 20;

interface RespostaConsulta {
  fontesConsultadas: string[];
  fontesEmCache: string[];
  chamadasEvitadas: number;
  scoreRelacional?: number;
  evidencias?: unknown[];
}

async function consultar(base: string, cnpj: string): Promise<RespostaConsulta> {
  const r = await fetch(`${base}/api/v1/consultas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cnpj }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} para ${cnpj}`);
  return (await r.json()) as RespostaConsulta;
}

/** Remove o registro de ingestao, devolvendo a entidade ao estado frio. */
async function esfriar(driver: Driver, cnpj: string): Promise<void> {
  const s = driver.session();
  try {
    await s.run(
      `MATCH (f:FetchLog) WHERE f.entityKey = $chave DETACH DELETE f`,
      { chave: `cnpj:${cnpj}` },
    );
  } finally {
    await s.close();
  }
}

async function main(): Promise<void> {
  const env = lerEnv();
  const base = `http://localhost:${env.PORT ?? '3000'}`;
  const driver = criarDriver(env);

  try {
    await fetch(`${base}/api/v1/connectors`).catch(() => {
      throw new Error(`API nao responde em ${base}. Suba com: npm run docker:up`);
    });

    const porCnpj: Record<string, unknown>[] = [];
    const friasMs: number[] = [];
    const quentesMs: number[] = [];
    let chamadasFeitas = 0;
    let chamadasEvitadas = 0;

    for (const cnpj of CNPJS) {
      process.stdout.write(`  ${cnpj} ... `);
      try {
        await esfriar(driver, cnpj);

        const [fria, msFria] = await cronometrar(() => consultar(base, cnpj));
        const [quente, msQuente] = await cronometrar(() => consultar(base, cnpj));

        // Amostra maior so no caminho quente: ele e barato e e dele que se
        // quer o percentil estavel. Repetir o frio custaria uma rodada
        // completa de chamadas externas por iteracao.
        const repeticoes: number[] = [msQuente];
        for (let i = 1; i < REPETICOES_QUENTE; i++) {
          const [, ms] = await cronometrar(() => consultar(base, cnpj));
          repeticoes.push(ms);
        }

        friasMs.push(msFria);
        quentesMs.push(...repeticoes);
        chamadasFeitas += fria.fontesConsultadas.length;
        // Toda consulta quente evita o mesmo conjunto de fontes, nao apenas
        // a primeira: contar so uma subestimaria a economia na proporcao do
        // numero de repeticoes.
        chamadasEvitadas += quente.chamadasEvitadas * repeticoes.length;

        porCnpj.push({
          cnpj,
          frio_ms: Number(msFria.toFixed(1)),
          quente_media_ms: Number(
            (repeticoes.reduce((s, v) => s + v, 0) / repeticoes.length).toFixed(1),
          ),
          aceleracao: Number(
            (msFria / (repeticoes.reduce((s, v) => s + v, 0) / repeticoes.length)).toFixed(1),
          ),
          fontes_chamadas_frio: fria.fontesConsultadas.length,
          chamadas_evitadas_quente: quente.chamadasEvitadas,
          score: quente.scoreRelacional ?? 0,
          score_igual: fria.scoreRelacional === quente.scoreRelacional,
        });
        console.log(
          `frio ${num(msFria)}ms -> quente ${num(repeticoes[0])}ms ` +
          `(evitadas ${quente.chamadasEvitadas})`,
        );
      } catch (e) {
        console.log(`falhou: ${(e as Error).message}`);
      }
    }

    if (friasMs.length === 0) {
      throw new Error('nenhuma consulta concluiu; verifique PT_API_KEY e a rede');
    }

    const frio = estatisticas(friasMs);
    const quente = estatisticas(quentesMs);
    const totalPossivel = chamadasFeitas + chamadasEvitadas;

    salvarCsv('bench/resultados/cache_por_cnpj.csv', porCnpj);
    salvarCsv('bench/resultados/cache_resumo.csv', [
      {
        cenario: 'cache_miss',
        n: frio.n,
        media_ms: Number(frio.media.toFixed(1)),
        p50_ms: Number(frio.p50.toFixed(1)),
        p95_ms: Number(frio.p95.toFixed(1)),
        min_ms: Number(frio.min.toFixed(1)),
        max_ms: Number(frio.max.toFixed(1)),
      },
      {
        cenario: 'cache_hit',
        n: quente.n,
        media_ms: Number(quente.media.toFixed(1)),
        p50_ms: Number(quente.p50.toFixed(1)),
        p95_ms: Number(quente.p95.toFixed(1)),
        min_ms: Number(quente.min.toFixed(1)),
        max_ms: Number(quente.max.toFixed(1)),
      },
    ]);

    console.log('\n=== consulta com e sem cache em grafo ===');
    imprimirTabela(
      ['cenario', 'n', 'media (ms)', 'p50 (ms)', 'p95 (ms)'],
      [
        ['sem cache (miss)', String(frio.n), num(frio.media), num(frio.p50), num(frio.p95)],
        ['com cache (hit)', String(quente.n), num(quente.media), num(quente.p50), num(quente.p95)],
      ],
    );
    console.log(
      `\n  Aceleracao media: ${num(frio.media / quente.media)}x\n` +
      `  Requisicoes externas evitadas: ${chamadasEvitadas}/${totalPossivel} ` +
      `(${num((chamadasEvitadas / totalPossivel) * 100, 1)}%)`,
    );
  } finally {
    await driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

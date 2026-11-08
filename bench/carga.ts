import { Driver } from 'neo4j-driver';
import {
  criarDriver, estatisticas, salvarCsv, num, imprimirTabela,
} from './lib/bench';

/**
 * Teste de carga: como a camada de persistencia se comporta sob consultas
 * concorrentes.
 *
 * Complementa o experimento de travessia, que mede a consulta isolada. Aqui
 * interessa o ponto de saturacao: ate quantas consultas simultaneas a
 * latencia permanece estavel, e onde o p95 comeca a degradar. E o dado que
 * sustenta afirmar que a camada serve a um gateway, e nao apenas a uma
 * consulta de laboratorio.
 *
 * A carga e aplicada direto no Neo4j, sem passar pela API, para que o
 * numero descreva a persistencia e nao o Express.
 */

const CONCORRENCIAS = [1, 2, 4, 8, 16, 32];
const CONSULTAS_POR_NIVEL = 600;
const PROFUNDIDADE = 4;

const CONSULTA = `
  MATCH (alvo:Company {cnpj: $cnpj})
  OPTIONAL MATCH path = (alvo)-[*1..${PROFUNDIDADE}]-(s:Sanction)
  WITH s, min(length(path)) AS d
  WHERE s IS NOT NULL
  RETURN s.tipo AS sancao, d AS distancia
  ORDER BY distancia ASC
`;

async function totalEmpresas(driver: Driver): Promise<number> {
  const s = driver.session({ defaultAccessMode: 'READ' });
  try {
    const r = await s.run(`MATCH (c:Company:Sintetico) RETURN count(c) AS n`);
    return Number(r.records[0].get('n'));
  } finally {
    await s.close();
  }
}

/** Um trabalhador consome da fila compartilhada ate ela esvaziar. */
async function trabalhador(
  driver: Driver,
  restantes: { valor: number },
  empresas: number,
  amostras: number[],
): Promise<void> {
  const s = driver.session({ defaultAccessMode: 'READ' });
  try {
    for (;;) {
      if (restantes.valor <= 0) return;
      restantes.valor -= 1;
      const cnpj =
        '99' + String(Math.floor(Math.random() * empresas)).padStart(6, '0');
      const inicio = process.hrtime.bigint();
      await s.run(CONSULTA, { cnpj });
      amostras.push(Number(process.hrtime.bigint() - inicio) / 1_000_000);
    }
  } finally {
    await s.close();
  }
}

async function main(): Promise<void> {
  const driver = criarDriver();
  try {
    const empresas = await totalEmpresas(driver);
    if (empresas === 0) {
      throw new Error('sem grafo sintetico; rode: npm run bench:seed');
    }
    console.log(`Base: ${empresas} empresas sinteticas, profundidade ${PROFUNDIDADE}\n`);

    // Aquecimento fora da medicao.
    await trabalhador(driver, { valor: 100 }, empresas, []);

    const linhas: Record<string, unknown>[] = [];

    for (const concorrencia of CONCORRENCIAS) {
      const amostras: number[] = [];
      const restantes = { valor: CONSULTAS_POR_NIVEL };

      const inicio = process.hrtime.bigint();
      await Promise.all(
        Array.from({ length: concorrencia }, () =>
          trabalhador(driver, restantes, empresas, amostras),
        ),
      );
      const totalMs = Number(process.hrtime.bigint() - inicio) / 1_000_000;

      const e = estatisticas(amostras);
      const vazao = (amostras.length / totalMs) * 1000;
      linhas.push({
        concorrencia,
        consultas: amostras.length,
        duracao_s: Number((totalMs / 1000).toFixed(2)),
        vazao_cps: Number(vazao.toFixed(1)),
        media_ms: Number(e.media.toFixed(2)),
        p50_ms: Number(e.p50.toFixed(2)),
        p95_ms: Number(e.p95.toFixed(2)),
        p99_ms: Number(e.p99.toFixed(2)),
        max_ms: Number(e.max.toFixed(2)),
      });
      console.log(
        `  ${String(concorrencia).padStart(2)} simultaneas: ` +
        `${num(vazao, 1)} consultas/s  media ${num(e.media)}ms  p95 ${num(e.p95)}ms`,
      );
    }

    salvarCsv('bench/resultados/carga.csv', linhas);

    console.log('\n=== vazao e latencia por nivel de concorrencia ===');
    imprimirTabela(
      ['simultaneas', 'consultas/s', 'media (ms)', 'p95 (ms)', 'p99 (ms)'],
      linhas.map((l) => [
        String(l.concorrencia), String(l.vazao_cps),
        String(l.media_ms), String(l.p95_ms), String(l.p99_ms),
      ]),
    );

    const base = linhas[0];
    const topo = linhas[linhas.length - 1];
    console.log(
      `\n  Vazao de ${base.vazao_cps} para ${topo.vazao_cps} consultas/s ` +
      `(${num(Number(topo.vazao_cps) / Number(base.vazao_cps), 1)}x) ao passar ` +
      `de ${base.concorrencia} para ${topo.concorrencia} clientes simultaneos.`,
    );
  } finally {
    await driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

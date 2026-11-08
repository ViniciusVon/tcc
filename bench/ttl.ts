import { Driver } from 'neo4j-driver';
import { criarDriver, salvarCsv, imprimirTabela, num } from './lib/bench';

/**
 * Validacao do mecanismo de TTL (etapa vi do TCC), em duas partes.
 *
 * A primeira confere a GRANULARIDADE: para cada combinacao (rotulo, fonte)
 * presente no grafo, calcula expiresAt - fetchedAt e compara com a politica
 * declarada em ttl.config.ts. E o teste que pega a classe de defeito em que
 * a chave nao casa e tudo cai no fallback sem avisar.
 *
 * A segunda confere a EXPIRACAO FISICA: cria nos-sonda com vencimentos
 * controlados, dispara o job e verifica que foram removidos exatamente os
 * vencidos. Sustenta tambem o argumento de LGPD da subsecao 2.1.6, porque
 * demonstra exclusao efetiva e em cascata, e nao apenas marcacao logica.
 */

/** Espelha os defaults de src/connectors/ttl.config.ts, em segundos. */
const POLITICA: Record<string, number> = {
  'Company:RECEITA_FEDERAL': 30 * 24 * 3600,
  'Establishment:RECEITA_FEDERAL': 30 * 24 * 3600,
  'CNAE:RECEITA_FEDERAL': 30 * 24 * 3600,
  'Person:RECEITA_FEDERAL': 30 * 24 * 3600,
  'Address:RECEITA_FEDERAL': 90 * 24 * 3600,
  'Partnership:RECEITA_FEDERAL': 30 * 24 * 3600,
  'Sanction:CEIS': 7 * 24 * 3600,
  'Sanction:CNEP': 7 * 24 * 3600,
  'Company:CEIS': 7 * 24 * 3600,
  'Company:CNEP': 7 * 24 * 3600,
  'Person:CEIS': 7 * 24 * 3600,
  'Person:CNEP': 7 * 24 * 3600,
  'Fetch:RECEITA_FEDERAL': 30 * 24 * 3600,
  'Fetch:CEIS': 7 * 24 * 3600,
  'Fetch:CNEP': 7 * 24 * 3600,
};

interface LinhaGranularidade {
  rotulo: string;
  fonte: string;
  nos: number;
  ttl_observado_dias: number;
  ttl_esperado_dias: number | string;
  confere: string;
}

async function granularidade(driver: Driver): Promise<LinhaGranularidade[]> {
  const s = driver.session({ defaultAccessMode: 'READ' });
  try {
    const r = await s.run(`
      MATCH (n:CacheNode)
      WHERE n.fetchedAt IS NOT NULL AND n.expiresAt IS NOT NULL
        AND NOT n:Sintetico
      WITH [x IN labels(n) WHERE NOT x IN ['CacheNode','Sintetico']][0] AS rotulo,
           n.source AS fonte,
           duration.inSeconds(n.fetchedAt, n.expiresAt).seconds AS segundos
      RETURN rotulo, fonte, segundos, count(*) AS nos
      ORDER BY rotulo, fonte
    `);

    return r.records.map((x) => {
      const rotulo = String(x.get('rotulo'));
      const fonte = String(x.get('fonte'));
      const segundos = Number(x.get('segundos'));
      // FetchLog grava a politica sob a chave 'Fetch'.
      const chave = `${rotulo === 'FetchLog' ? 'Fetch' : rotulo}:${fonte}`;
      const esperado = POLITICA[chave];
      return {
        rotulo,
        fonte,
        nos: Number(x.get('nos')),
        ttl_observado_dias: Number((segundos / 86400).toFixed(2)),
        ttl_esperado_dias: esperado === undefined ? 'sem politica' : esperado / 86400,
        confere:
          esperado === undefined
            ? 'FALLBACK'
            : Math.abs(esperado - segundos) < 1
            ? 'ok'
            : 'DIVERGE',
      };
    });
  } finally {
    await s.close();
  }
}

interface CenarioSonda {
  nome: string;
  rotulo: string;
  fonte: string;
  diasParaVencer: number;
  quantidade: number;
}

const CENARIOS: CenarioSonda[] = [
  { nome: 'sancao vencida',        rotulo: 'Sanction', fonte: 'CEIS',            diasParaVencer: -1,  quantidade: 40 },
  { nome: 'sancao vigente',        rotulo: 'Sanction', fonte: 'CNEP',            diasParaVencer: 5,   quantidade: 25 },
  { nome: 'pessoa vencida',        rotulo: 'Person',   fonte: 'RECEITA_FEDERAL', diasParaVencer: -30, quantidade: 30 },
  { nome: 'pessoa vigente',        rotulo: 'Person',   fonte: 'RECEITA_FEDERAL', diasParaVencer: 10,  quantidade: 20 },
  { nome: 'registro de ingestao',  rotulo: 'FetchLog', fonte: 'CEIS',            diasParaVencer: -2,  quantidade: 15 },
];

async function criarSondas(driver: Driver): Promise<void> {
  const s = driver.session();
  try {
    await s.run(`MATCH (n:TtlProbe) DETACH DELETE n`);
    for (const [idx, c] of CENARIOS.entries()) {
      await s.run(
        `
        UNWIND range(0, $qtd - 1) AS i
        CREATE (n:TtlProbe:CacheNode {
          sonda: $nome,
          chave: $idx + '-' + toString(i),
          source: $fonte,
          fetchedAt: datetime(),
          expiresAt: datetime() + duration({days: $dias})
        })
        WITH n, i WHERE $dias < 0
        // Uma aresta para cada no vencido, para medir a cascata do DETACH
        // DELETE: a remocao do dado pessoal tem de levar o vinculo junto.
        CREATE (n)-[:PROBE_LINK]->(:TtlProbe:CacheNode {
          sonda: $nome + ' (vizinho)',
          chave: $idx + '-viz-' + toString(i),
          source: $fonte,
          fetchedAt: datetime(),
          expiresAt: datetime() + duration({days: 3650})
        })
        `,
        { qtd: c.quantidade, nome: c.nome, fonte: c.fonte, dias: c.diasParaVencer, idx: String(idx) },
      );
    }
  } finally {
    await s.close();
  }
}

async function contarSondas(driver: Driver): Promise<Record<string, number>> {
  const s = driver.session({ defaultAccessMode: 'READ' });
  try {
    const r = await s.run(
      `MATCH (n:TtlProbe) RETURN n.sonda AS sonda, count(*) AS c`,
    );
    const out: Record<string, number> = {};
    r.records.forEach((x) => (out[String(x.get('sonda'))] = Number(x.get('c'))));
    return out;
  } finally {
    await s.close();
  }
}

async function main(): Promise<void> {
  const driver = criarDriver();
  try {
    console.log('=== 1. granularidade do TTL por (rotulo, fonte) ===');
    const g = await granularidade(driver);
    if (g.length === 0) {
      console.log('  (nenhum dado real no grafo; rode uma consulta antes)');
    } else {
      imprimirTabela(
        ['rotulo', 'fonte', 'nos', 'TTL observado', 'TTL esperado', 'confere'],
        g.map((l) => [
          l.rotulo, l.fonte, String(l.nos),
          `${l.ttl_observado_dias} d`,
          typeof l.ttl_esperado_dias === 'number' ? `${l.ttl_esperado_dias} d` : l.ttl_esperado_dias,
          l.confere,
        ]),
      );
      salvarCsv('bench/resultados/ttl_granularidade.csv', g as unknown as Record<string, unknown>[]);
    }

    console.log('\n=== 2. expiracao fisica ===');
    await criarSondas(driver);
    const antes = await contarSondas(driver);

    const s = driver.session();
    let removidos = 0;
    try {
      // Mesma consulta do TtlExpiryService, em transacao implicita.
      const r = await s.run(`
        MATCH (n:CacheNode) WHERE n.expiresAt < datetime()
        CALL { WITH n DETACH DELETE n } IN TRANSACTIONS OF 10000 ROWS
      `);
      removidos = r.summary.counters.updates().nodesDeleted;
    } finally {
      await s.close();
    }

    const depois = await contarSondas(driver);
    const linhas = CENARIOS.map((c) => {
      const a = antes[c.nome] ?? 0;
      const d = depois[c.nome] ?? 0;
      const deveSumir = c.diasParaVencer < 0;
      const ok = deveSumir ? d === 0 : d === a;
      return {
        cenario: c.nome,
        fonte: c.fonte,
        vencimento_dias: c.diasParaVencer,
        antes: a,
        depois: d,
        esperado: deveSumir ? 'removido' : 'preservado',
        resultado: ok ? 'ok' : 'FALHOU',
      };
    });

    imprimirTabela(
      ['cenario', 'fonte', 'vence em', 'antes', 'depois', 'esperado', 'resultado'],
      linhas.map((l) => [
        l.cenario, l.fonte, `${l.vencimento_dias} d`,
        String(l.antes), String(l.depois), l.esperado, l.resultado,
      ]),
    );
    salvarCsv('bench/resultados/ttl_expiracao.csv', linhas as unknown as Record<string, unknown>[]);

    const vizinhos = Object.entries(depois).filter(([k]) => k.includes('vizinho'));
    console.log(
      `\n  Nos removidos pelo job: ${removidos}\n` +
      `  Vizinhos ainda vigentes apos a cascata: ` +
      `${vizinhos.reduce((s2, [, v]) => s2 + v, 0)} ` +
      `(o DETACH DELETE remove a aresta, nao o vizinho)`,
    );

    const falhas = linhas.filter((l) => l.resultado !== 'ok').length;
    console.log(
      falhas === 0
        ? '\n  Todos os cenarios conferem.'
        : `\n  ${falhas} cenario(s) falharam.`,
    );

    await driver.session().run(`MATCH (n:TtlProbe) DETACH DELETE n`).catch(() => undefined);
  } finally {
    await driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

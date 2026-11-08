import { Driver } from 'neo4j-driver';
import { criarDriver, cronometrar, num } from './lib/bench';

/**
 * Gerador de grafo cadastral sintético para os experimentos do TCC.
 *
 * Topologia (secao 2.2.1): empresas ligadas entre si por socios
 * compartilhados, que e o padrao que a analise de conformidade persegue.
 * A cadeia e deliberada, para que exista sancao alcancavel em cada
 * profundidade medida:
 *
 *   1 salto  empresa -> sancao propria
 *   2 saltos empresa <- socio -> sancao do socio
 *   3 saltos empresa <- socio-ponte -> empresa vizinha -> sancao
 *   4 saltos empresa <- socio-ponte -> vizinha <- socio -> sancao do socio
 *
 * A cada 10 empresas um endereco e compartilhado, criando um segundo tipo
 * de ponte (empresa-estabelecimento-endereco-estabelecimento-empresa), que
 * densifica a vizinhanca sem alterar o grau medio por entidade.
 *
 * Tudo recebe o rotulo :Sintetico, o que permite remover os dados do
 * experimento sem tocar no que veio das APIs reais. Os identificadores
 * comecam por 99 justamente para nao colidirem com CNPJ de verdade.
 */

const LOTE = 5_000;

const pad = (n: number, casas: number): string => String(n).padStart(casas, '0');
const cnpjRaiz = (i: number): string => '99' + pad(i, 6);
const cnpjCompleto = (i: number): string => cnpjRaiz(i) + '000199';
/** Mascara deterministica e unica para indices abaixo de 1.000.000. */
const cpfMascarado = (p: number): string => {
  const d = pad(p, 6);
  return `***.${d.slice(0, 3)}.${d.slice(3, 6)}-**`;
};

export interface ParametrosSeed {
  empresas: number;
  /**
   * Deslocamentos que ligam cada pessoa as empresas (pIdx + desloc) % N.
   * Valores coprimos entre si evitam que as ligacoes se concentrem em uma
   * vizinhanca local, o que produziria uma cadeia em vez de uma rede.
   * O tamanho da lista e o grau societario medio de cada lado.
   */
  deslocamentos: number[];
  taxaSancaoEmpresa: number;
  taxaSancaoPessoa: number;
}

export const PADRAO: ParametrosSeed = {
  empresas: 1_000,
  deslocamentos: [0, 1, 7, 53, 211, 1009],
  taxaSancaoEmpresa: 0.15,
  taxaSancaoPessoa: 0.1,
};

async function emLotes(
  driver: Driver,
  total: number,
  cypher: string,
  params: Record<string, unknown> = {},
): Promise<void> {
  const s = driver.session();
  try {
    for (let i = 0; i < total; i += LOTE) {
      const ate = Math.min(i + LOTE, total);
      await s.run(cypher, { ...params, de: i, ate });
      process.stdout.write(`\r    ${ate}/${total}`);
    }
    process.stdout.write('\r' + ' '.repeat(40) + '\r');
  } finally {
    await s.close();
  }
}

export async function semear(driver: Driver, p: ParametrosSeed): Promise<void> {
  console.log(
    `  empresas=${p.empresas} pessoas=${p.empresas} ` +
    `grau societario=${p.deslocamentos.length}`,
  );

  // 1) Empresas, estabelecimentos e enderecos.
  console.log('  [1/4] empresas, estabelecimentos e enderecos');
  await emLotes(
    driver,
    p.empresas,
    `
    UNWIND range($de, $ate - 1) AS i
    MERGE (c:Company:CacheNode:Sintetico {cnpj: '99' + right('000000' + toString(i), 6)})
    ON CREATE SET c.razaoSocial = 'EMPRESA SINTETICA ' + i,
                  c.situacao = 'ATIVA',
                  c.source = 'SINTETICO',
                  c.fetchedAt = datetime(),
                  c.expiresAt = datetime() + duration({days: 3650})
    MERGE (e:Establishment:CacheNode:Sintetico {cnpjCompleto: '99' + right('000000' + toString(i), 6) + '000199'})
    ON CREATE SET e.tipo = 'MATRIZ',
                  e.source = 'SINTETICO',
                  e.fetchedAt = datetime(),
                  e.expiresAt = datetime() + duration({days: 3650})
    MERGE (c)-[:HAS_ESTABLISHMENT]->(e)
    WITH i, e, toInteger(i / 10) AS grupoEndereco
    MERGE (a:Address:CacheNode:Sintetico {cep: '70000-' + right('000' + toString(grupoEndereco % 1000), 3),
                                          numero: toString(grupoEndereco),
                                          complemento: ''})
    ON CREATE SET a.logradouro = 'VIA SINTETICA ' + grupoEndereco,
                  a.municipio = 'BRASILIA', a.uf = 'DF',
                  a.source = 'SINTETICO',
                  a.fetchedAt = datetime(),
                  a.expiresAt = datetime() + duration({days: 3650})
    MERGE (e)-[:HAS_ADDRESS]->(a)
    `,
  );

  // 2) Socios. Cada pessoa participa de varias empresas, em deslocamentos
  //    coprimos que espalham as ligacoes pela base inteira. E esse fator de
  //    ramificacao que faz a vizinhanca crescer com a profundidade: sem ele
  //    a travessia visita poucas dezenas de nos e a medicao so captura o
  //    custo de ida e volta ao servidor.
  console.log('  [2/4] socios e participacoes societarias');
  await emLotes(
    driver,
    p.empresas,
    `
    UNWIND range($de, $ate - 1) AS pIdx
    MERGE (pe:Person:CacheNode:Sintetico {cpfMascarado: '***.' +
            substring(right('000000' + toString(pIdx), 6), 0, 3) + '.' +
            substring(right('000000' + toString(pIdx), 6), 3, 3) + '-**'})
    ON CREATE SET pe.nome = 'SOCIO SINTETICO ' + pIdx,
                  pe.classificacao = 'NATURAL',
                  pe.source = 'SINTETICO',
                  pe.fetchedAt = datetime(),
                  pe.expiresAt = datetime() + duration({days: 3650})
    WITH pe, pIdx
    UNWIND $deslocamentos AS desloc
    // toInteger e obrigatorio: o driver envia $empresas como Float, o
    // modulo herda o tipo, e toString(5.0) produziria '5.0' — o CNPJ
    // calculado sairia como '990005.0' e o MATCH abaixo nunca casaria.
    WITH pe, toInteger((pIdx + desloc) % $empresas) AS alvo
    MATCH (c:Company {cnpj: '99' + right('000000' + toString(alvo), 6)})
    MERGE (pe)-[r:IS_PARTNER_OF]->(c)
    ON CREATE SET r.qualificacao = 'Q49', r.percentualCapital = 10.0,
                  r.source = 'SINTETICO',
                  r.fetchedAt = datetime(),
                  r.expiresAt = datetime() + duration({days: 3650})
    `,
    { deslocamentos: p.deslocamentos, empresas: p.empresas },
  );

  // 3) Sancoes de empresa.
  console.log('  [3/4] sancoes de empresa');
  await emLotes(
    driver,
    p.empresas,
    `
    UNWIND range($de, $ate - 1) AS i
    WITH i WHERE i % toInteger(1.0 / $taxa) = 0
    MATCH (c:Company {cnpj: '99' + right('000000' + toString(i), 6)})
    MERGE (s:Sanction:CacheNode:Sintetico {id: 'sint-emp-' + toString(i)})
    ON CREATE SET s.tipo = 'Suspensao', s.orgao = 'ORGAO SINTETICO',
                  s.dataInicio = date(), s.source = 'CEIS',
                  s.fetchedAt = datetime(),
                  s.expiresAt = datetime() + duration({days: 3650})
    MERGE (c)-[r:HAS_SANCTION]->(s)
    ON CREATE SET r.source = 'CEIS', r.fetchedAt = datetime(),
                  r.expiresAt = datetime() + duration({days: 3650})
    `,
    { taxa: p.taxaSancaoEmpresa },
  );

  // 4) Sancoes de pessoa fisica, que criam o alcance de 2 e 4 saltos.
  console.log('  [4/4] sancoes de pessoa fisica');
  await emLotes(
    driver,
    p.empresas,
    `
    UNWIND range($de, $ate - 1) AS p
    WITH p WHERE p % toInteger(1.0 / $taxa) = 0
    MATCH (pe:Person {cpfMascarado: '***.' +
            substring(right('000000' + toString(p), 6), 0, 3) + '.' +
            substring(right('000000' + toString(p), 6), 3, 3) + '-**'})
    MERGE (s:Sanction:CacheNode:Sintetico {id: 'sint-pes-' + toString(p)})
    ON CREATE SET s.tipo = 'Impedimento', s.orgao = 'ORGAO SINTETICO',
                  s.dataInicio = date(), s.source = 'CNEP',
                  s.fetchedAt = datetime(),
                  s.expiresAt = datetime() + duration({days: 3650})
    MERGE (pe)-[r:HAS_SANCTION]->(s)
    ON CREATE SET r.source = 'CNEP', r.fetchedAt = datetime(),
                  r.expiresAt = datetime() + duration({days: 3650})
    `,
    { taxa: p.taxaSancaoPessoa },
  );
}

export async function censo(driver: Driver): Promise<{ nos: number; arestas: number }> {
  const s = driver.session();
  try {
    const n = await s.run(`MATCH (n:Sintetico) RETURN count(n) AS c`);
    const r = await s.run(
      `MATCH (:Sintetico)-[r]->(:Sintetico) RETURN count(r) AS c`,
    );
    return {
      nos: n.records[0].get('c') as number,
      arestas: r.records[0].get('c') as number,
    };
  } finally {
    await s.close();
  }
}

export async function limpar(driver: Driver): Promise<void> {
  const s = driver.session();
  try {
    await s.run(`
      MATCH (n:Sintetico)
      CALL { WITH n DETACH DELETE n } IN TRANSACTIONS OF 10000 ROWS
    `);
  } finally {
    await s.close();
  }
}

async function main(): Promise<void> {
  const arg = (nome: string, padrao: number): number => {
    const a = process.argv.find((x) => x.startsWith(`--${nome}=`));
    return a ? Number(a.split('=')[1]) : padrao;
  };

  const driver = criarDriver();
  try {
    if (process.argv.includes('--limpar')) {
      console.log('Removendo dados sinteticos...');
      const [, ms] = await cronometrar(() => limpar(driver));
      console.log(`Removidos em ${num(ms / 1000)}s`);
      return;
    }

    const p: ParametrosSeed = {
      empresas: arg('empresas', PADRAO.empresas),
      deslocamentos: PADRAO.deslocamentos,
      taxaSancaoEmpresa: arg('taxaSancaoEmpresa', PADRAO.taxaSancaoEmpresa),
      taxaSancaoPessoa: arg('taxaSancaoPessoa', PADRAO.taxaSancaoPessoa),
    };

    console.log('Semeando grafo sintetico...');
    const [, ms] = await cronometrar(() => semear(driver, p));
    const c = await censo(driver);
    console.log(
      `Pronto em ${num(ms / 1000)}s — ${c.nos} nos, ${c.arestas} arestas sinteticas`,
    );
  } finally {
    await driver.close();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

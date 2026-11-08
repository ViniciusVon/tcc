import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import neo4j, { Driver } from 'neo4j-driver';

/** Lê o .env sem depender do ConfigModule, que exige o contexto do Nest. */
export function lerEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const bruto = readFileSync(resolve(process.cwd(), '.env'), 'utf8');
  for (const linha of bruto.split(/\r?\n/)) {
    const m = linha.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  return env;
}

export function criarDriver(env = lerEnv()): Driver {
  return neo4j.driver(
    env.NEO4J_URI,
    neo4j.auth.basic(env.NEO4J_USERNAME, env.NEO4J_PASSWORD),
    { disableLosslessIntegers: true },
  );
}

export interface Estatisticas {
  n: number;
  media: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  desvio: number;
}

/**
 * Percentil por interpolação linear entre postos, o método padrão para
 * amostras pequenas. Com n=100 e p95, o resultado cai entre a 95a e a 96a
 * observação em vez de simplesmente arredondar para uma delas.
 */
function percentil(ordenado: number[], p: number): number {
  if (ordenado.length === 1) return ordenado[0];
  const pos = (ordenado.length - 1) * p;
  const base = Math.floor(pos);
  const resto = pos - base;
  const proximo = ordenado[base + 1] ?? ordenado[base];
  return ordenado[base] + resto * (proximo - ordenado[base]);
}

export function estatisticas(amostras: number[]): Estatisticas {
  if (amostras.length === 0) {
    throw new Error('estatisticas() recebeu amostra vazia');
  }
  const ord = [...amostras].sort((a, b) => a - b);
  const media = ord.reduce((s, v) => s + v, 0) / ord.length;
  const variancia = ord.reduce((s, v) => s + (v - media) ** 2, 0) / ord.length;
  return {
    n: ord.length,
    media,
    p50: percentil(ord, 0.5),
    p95: percentil(ord, 0.95),
    p99: percentil(ord, 0.99),
    min: ord[0],
    max: ord[ord.length - 1],
    desvio: Math.sqrt(variancia),
  };
}

/** Cronometra uma função assíncrona em milissegundos, com resolução de ns. */
export async function cronometrar<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const inicio = process.hrtime.bigint();
  const valor = await fn();
  const fim = process.hrtime.bigint();
  return [valor, Number(fim - inicio) / 1_000_000];
}

export function salvarCsv(caminho: string, linhas: Record<string, unknown>[]): void {
  if (linhas.length === 0) return;
  const colunas = Object.keys(linhas[0]);
  const escapar = (v: unknown): string => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    colunas.join(','),
    ...linhas.map((l) => colunas.map((c) => escapar(l[c])).join(',')),
  ].join('\n');
  mkdirSync(dirname(caminho), { recursive: true });
  writeFileSync(caminho, csv + '\n', 'utf8');
  console.log(`  -> ${caminho}`);
}

export const num = (v: number, casas = 2): string => v.toFixed(casas);

/** Tabela de largura fixa para colar direto no texto do artigo. */
export function imprimirTabela(cabecalho: string[], linhas: string[][]): void {
  const larguras = cabecalho.map((c, i) =>
    Math.max(c.length, ...linhas.map((l) => (l[i] ?? '').length)),
  );
  const linha = (cels: string[]) =>
    '  ' + cels.map((c, i) => c.padEnd(larguras[i])).join('  ');
  console.log(linha(cabecalho));
  console.log('  ' + larguras.map((w) => '-'.repeat(w)).join('  '));
  linhas.forEach((l) => console.log(linha(l)));
}

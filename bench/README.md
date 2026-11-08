# Experimentos empíricos

Instrumentação das etapas (v) e (vi) do plano de trabalho. Cada script
escreve um CSV em `bench/resultados/` e imprime a tabela já formatada.

```bash
npm run bench:seed        # grafo sintético (padrão: 1.000 empresas)
npm run bench:travessia   # latência e dbHits por profundidade e tamanho
npm run bench:cache       # consulta com e sem cache em grafo
npm run bench:ttl         # granularidade e expiração física do TTL
npm run bench:carga       # vazão e latência sob concorrência
npm run bench:limpar      # remove os dados sintéticos
```

Os experimentos exigem o Neo4j no ar (`npm run docker:up`); o de cache
exige também a API e uma `PT_API_KEY` válida.

## Grafo sintético

Os dados reais ingeridos pelas APIs formam um grafo de dezenas de nós, que
não sustenta nenhuma afirmação sobre travessia. O gerador constrói uma base
controlada com a topologia da seção 2.2.1: empresas ligadas entre si por
sócios compartilhados.

Cada pessoa participa de seis empresas, em deslocamentos coprimos
(`[0, 1, 7, 53, 211, 1009]`) sobre o índice da empresa. A escolha não é
decorativa: deslocamentos pequenos e consecutivos produziriam uma cadeia
local, em que a vizinhança cresce linearmente; os saltos longos espalham as
ligações pela base inteira e dão à vizinhança o crescimento geométrico que
caracteriza uma rede societária real. O fator de ramificação resultante é
seis de cada lado — seis sócios por empresa, seis empresas por sócio.

Tudo recebe o rótulo `:Sintetico` e CNPJ iniciado em `99`, de modo que os
dados do experimento nunca se confundem com os das APIs e podem ser
removidos sem tocar no restante do grafo.

## Por que medir `dbHits`

A ida e volta até o servidor custa cerca de 2 ms. Uma travessia de quatro
saltos sobre algumas centenas de nós custa frações de milissegundo. Medir
apenas o relógio do cliente afoga o sinal no ruído: a primeira versão deste
experimento chegou a indicar profundidade 4 mais rápida que profundidade 1,
resultado produzido inteiramente pelo aquecimento da JVM.

Por isso cada medição registra três grandezas:

- **tempo do cliente** — o que a aplicação percebe, incluindo rede;
- **tempo do servidor** — `resultAvailableAfter + resultConsumedAfter`, que
  exclui a ida e volta;
- **`dbHits`** — acessos ao armazenamento, somados sobre a árvore do plano
  via `PROFILE`. É a medida direta do trabalho do motor e a única imune a
  ruído de rede e de escalonamento do sistema operacional.

Três cuidados adicionais: aquecimento global antes da grade, ordem de
medição embaralhada entre as profundidades, e amostra de alvos gerada por
sequência pseudoaleatória de semente fixa, para que os tamanhos sejam
comparáveis entre si.

## Leitura dos resultados

A grade cruza profundidade e tamanho da base justamente para separar os
dois efeitos que a subseção 2.1.2 distingue. Na vertical, o custo deve
crescer com a profundidade. Na horizontal, deve permanecer estável ainda
que a base cresça cinquenta vezes — é essa estabilidade que materializa a
adjacência livre de índice.

O crescimento residual observado em quatro saltos entre 1.000 e 50.000
empresas não contradiz a propriedade: com mil empresas a vizinhança de
profundidade quatro satura a base e passa a revisitar nós já contados,
enquanto com cinquenta mil ela ainda encontra vértices inéditos.

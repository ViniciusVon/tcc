# syntax=docker/dockerfile:1

# ---------- build ----------
FROM node:22-alpine AS build
WORKDIR /app

# As dependências mudam menos que o código: instalar antes do COPY do fonte
# faz o cache de camadas sobreviver a cada alteração em src/.
COPY package*.json ./
RUN npm ci

COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm run build

# Descarta as dependências de desenvolvimento, que não vão para a imagem final.
RUN npm prune --omit=dev

# ---------- runtime ----------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# As migrations são lidas em tempo de execução, não compiladas: precisam ser
# copiadas à parte. MIGRATIONS_PATH resolve a partir do WORKDIR.
COPY migrations ./migrations

# O node:alpine já traz o usuário 'node' sem privilégios.
USER node

EXPOSE 3000

# O healthcheck usa o endpoint que não depende de API externa nem de escrita
# no grafo, só do Nest ter subido e do registry ter sido resolvido.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/connectors > /dev/null || exit 1

CMD ["node", "dist/main.js"]

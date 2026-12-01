FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git openssl && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run lint && npm run typecheck && npm test && NODE_OPTIONS=--max-old-space-size=3072 npm run build && npm prune --omit=dev --no-audit --no-fund && node -e "require('node:fs').rmSync('/app/.next/cache', {recursive:true,force:true})"

FROM base AS runtime
ARG CODEX_VERSION=0.172.0
ARG CLAUDE_VERSION=2.1.332
RUN npm install -g --no-audit --no-fund @openai/codex@${CODEX_VERSION} @anthropic-ai/claude-code@${CLAUDE_VERSION}
COPY --from=build --chown=node:node /app /app
ARG APP_REVISION=unknown
LABEL org.opencontainers.image.revision=${APP_REVISION}
ENV APP_REVISION=${APP_REVISION}
USER node
EXPOSE 3000
# Container-private listener; Compose publishes only on the host's loopback.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]

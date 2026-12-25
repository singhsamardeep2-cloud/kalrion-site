# syntax=docker/dockerfile:1.7
# Multi-stage production container for @kalrion/api (Cloud Run ready)

FROM node:26-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app

# 1. Install workspace dependencies with frozen lockfile
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY apps/api/package.json ./apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @kalrion/api...

# 2. Build contracts + API
FROM deps AS builder
COPY packages/contracts ./packages/contracts
COPY apps/api ./apps/api
RUN pnpm --filter @kalrion/contracts build && pnpm --filter @kalrion/api build
RUN pnpm --filter @kalrion/api deploy --legacy --prod /prod/api

# 3. Minimal non-root runtime image
FROM node:26-alpine AS runtime
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
WORKDIR /app

RUN addgroup -S kalrion && adduser -S kalrion -G kalrion
COPY --from=builder --chown=kalrion:kalrion /prod/api ./

USER kalrion
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]

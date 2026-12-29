# syntax=docker/dockerfile:1
FROM node:24 AS build

# Node.js uses its own CA bundle; add system certs for sites like apps.usfa.fema.gov
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt

WORKDIR /usr/src/app

ARG NPM_TOKEN

COPY package*.json .npmrc ./

RUN npm install

COPY . ./

RUN npm run build

FROM build AS build-prod

WORKDIR /usr/src/app
COPY --from=build /usr/src/app ./

RUN npm prune --production

FROM node:24-slim AS prod

# Slim image doesn't include CA certs; install them for sites like apps.usfa.fema.gov
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libjemalloc2 && rm -rf /var/lib/apt/lists/*
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt

WORKDIR /usr/src/app

COPY --from=build-prod /usr/src/app/package*.json ./
COPY --from=build-prod /usr/src/app/node_modules node_modules
COPY --from=build-prod /usr/src/app/dist dist

CMD ["sh", "-c", "if [ \"$FEED_REQUESTS_START_TARGET\" = api ]; then \
    export LD_PRELOAD=\"${LD_PRELOAD:-libjemalloc.so.2}\"; \
    export MALLOC_CONF=\"${MALLOC_CONF:-narenas:2,dirty_decay_ms:2000}\"; \
    fi; exec node ./dist/main"]

# The Baobab services, one image: each runs as its own container with its own command,
# `bun baobab/<name>/src/main.ts`.
#
# They import the validators generated from the API spec (app/src/lib/api/generated) and a few
# helpers from each other, so they run from a copy of the workspace, not from bundles.

FROM oven/bun:1.5
WORKDIR /srv
COPY package.json bun.lock bunfig.toml tsconfig.base.json ./
COPY app/package.json app/
COPY shared/package.json shared/
COPY extension/package.json extension/
COPY management-agent/package.json management-agent/
COPY tokens/package.json tokens/
COPY baobab/ baobab/
RUN bun install --frozen-lockfile --production --filter './baobab/*'
COPY app/src/lib/api/generated app/src/lib/api/generated
# The generated validators sit under app/ and import zod, which the filtered install gives only the
# Baobab packages: give app/ the same one, so they resolve it as they do in a full checkout.
RUN mkdir -p app/node_modules \
  && ln -s "$(readlink -f baobab/fleet/node_modules/zod)" app/node_modules/zod
COPY examples/small-business examples/small-business
# Where the services that keep state write it (a volume in the compose file), owned by the user
# they run as, so the volume starts writable.
RUN mkdir -p /data && chown bun:bun /data
USER bun
ENV HOST=0.0.0.0

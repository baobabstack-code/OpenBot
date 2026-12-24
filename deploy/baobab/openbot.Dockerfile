# OpenBot as Baobab Stack runs it: CopilotKit's published image, with the fork's own app and the
# small-business package in it.
#
# The image serves whichever built app APP_DIST_DIR names, so the fork's app (the role templates
# among its changes) is built here and put beside CopilotKit's. The server reads TENANT_PACKAGE_DIR
# relative to /app/server, so the package goes to /app/examples/small-business.
#
# Built from the repository root (deploy/baobab/build.sh does it), at the server tag
# backend-images.env pins, so the app is always built against the server it runs on.

ARG OPENBOT_BACKEND_TAG

# The app, built from this checkout with the small-business package's branding.
FROM oven/bun:1.5 AS app
WORKDIR /src
COPY . .
ENV TENANT_PACKAGE_DIR=../examples/small-business
RUN touch .env \
  && bun install --frozen-lockfile \
  && bun run --cwd app build

FROM ghcr.io/copilotkit/openbot:${OPENBOT_BACKEND_TAG}
COPY --from=app /src/app/dist /opt/baobab/app
COPY examples/small-business /app/examples/small-business
ENV APP_DIST_DIR=/opt/baobab/app \
  TENANT_PACKAGE_DIR=../examples/small-business

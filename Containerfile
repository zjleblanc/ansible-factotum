# syntax=docker/dockerfile:1
# Multi-stage UBI9 build for ansible-factotum (API + SPA in one image).
ARG NODE_BUILDER=registry.access.redhat.com/ubi9/nodejs-24:latest
ARG NODE_RUNTIME=registry.access.redhat.com/ubi9/nodejs-24-minimal:latest

# ---- build ----
# Runs on the build host's architecture: the output is architecture-independent JS, so multi-arch
# builds compile once and only the runtime stage runs per target platform.
FROM --platform=$BUILDPLATFORM ${NODE_BUILDER} AS build
USER 0
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY packages packages
COPY apps apps
RUN npm run build

# ---- runtime ----
FROM ${NODE_RUNTIME}
USER 0
# git CLI is the store backend (partial clone + cat-file).
RUN microdnf install -y git-core && microdnf clean all \
 && git config --system safe.directory '*' \
 && mkdir -p /data /opt/app && chgrp -R 0 /data /opt/app && chmod -R g=u /data /opt/app
WORKDIR /opt/app
COPY --from=build /src/package.json /src/package-lock.json ./
COPY --from=build /src/packages/core/package.json packages/core/
COPY --from=build /src/apps/server/package.json apps/server/
COPY --from=build /src/apps/web/package.json apps/web/
RUN npm ci --omit=dev --no-audit --no-fund -w @factotum/server -w @factotum/core --include-workspace-root=false \
 && npm cache clean --force
COPY --from=build /src/packages/core/dist packages/core/dist
COPY --from=build /src/apps/server/dist apps/server/dist
COPY --from=build /src/apps/web/dist apps/web/dist

ENV NODE_ENV=production \
    HOME=/data \
    PORT=8080 \
    FACTOTUM_DATA_DIR=/data \
    FACTOTUM_STATIC_DIR=/opt/app/apps/web/dist \
    FACTOTUM_LOG_REQUESTS=0
EXPOSE 8080
VOLUME /data
# OpenShift/MicroShift run with an arbitrary UID in group 0.
USER 1001
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/server/dist/main.js"]

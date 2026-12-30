FROM oven/bun:1.3 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile
COPY apps apps
COPY catalog catalog
RUN cd apps/web && bunx vite build

# The simulator needs only Bun and the built UI, without Docker or VM tooling.
FROM oven/bun:1.3 AS demo
WORKDIR /app
RUN mkdir /data && chown bun:bun /data
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/server apps/server
COPY --from=build /app/apps/web/dist apps/web/dist
COPY catalog catalog
WORKDIR /app/apps/server
USER bun
ENV SPACE_DEMO=1 SPACE_VERSION=demo NODE_ENV=production PORT=3000 SPACE_DATA=/data SPACE_WEB_DIST=/app/apps/web/dist SPACE_CATALOG=/app/catalog/apps.yaml
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --start-interval=2s CMD bun -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(h=>process.exit(h.ok && h.demo ? 0 : 1))"
CMD ["bun", "src/index.ts"]

FROM golang:1.27-trixie AS streamer
RUN apt-get update \
  && apt-get install -y --no-install-recommends pkg-config libavcodec-dev libavfilter-dev libavutil-dev libswresample-dev libva-dev \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY apps/streamer/go.mod apps/streamer/go.sum ./
COPY apps/streamer/third_party third_party
RUN go mod download
COPY apps/streamer ./
RUN CGO_ENABLED=1 go build -trimpath -ldflags="-s -w" -o /out/space-stream .

FROM docker:29-cli AS dockercli

FROM oven/bun:1.3
ARG SPACE_VERSION=dev
RUN apt-get update \
  && apt-get install -y --no-install-recommends zip ca-certificates util-linux ffmpeg poppler-utils intel-media-va-driver \
  && rm -rf /var/lib/apt/lists/*
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
WORKDIR /app
COPY --from=streamer /out/space-stream /app/bin/space-stream
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/server apps/server
COPY --from=build /app/apps/web/dist apps/web/dist
COPY catalog catalog
WORKDIR /app/apps/server
ENV SPACE_VERSION=$SPACE_VERSION NODE_ENV=production PORT=3000 SPACE_DATA=/data SPACE_WEB_DIST=/app/apps/web/dist SPACE_CATALOG=/app/catalog/apps.yaml
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s CMD bun -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "src/index.ts"]

FROM oven/bun:1.3 AS build
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
COPY apps/android/package.json apps/android/
RUN bun install --frozen-lockfile --ignore-scripts
COPY packages packages
COPY apps/server apps/server
COPY apps/web apps/web
RUN bun run --cwd apps/web build

FROM oven/bun:1.3-slim
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages packages
COPY --from=build /app/apps/server apps/server
COPY --from=build /app/apps/web/dist apps/web/dist
COPY package.json ./
RUN printf '#!/bin/sh\nexec bun /app/apps/server/src/cli.ts "$@"\n' > /usr/local/bin/hours && chmod +x /usr/local/bin/hours
ENV NODE_ENV=production WEB_DIST=/app/apps/web/dist
# Starts as root only to hand the backups volume to bun, then drops to bun (deploy/start.sh).
COPY --chmod=755 deploy/start.sh /usr/local/bin/start
EXPOSE 8787
ENTRYPOINT ["/usr/local/bin/start"]
CMD ["bun", "apps/server/src/index.ts"]

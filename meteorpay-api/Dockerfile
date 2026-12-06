# Production image. Build from the meteorpay-api folder.
#
#   docker build -t meteorpay-api .
#   docker run -p 4000:4000 --env-file .env -v meteorpay-data:/data meteorpay-api
#
# The mobile web app is served from FRONTEND_DIR. Mount it (or COPY it in) - the
# docker-compose.yml in this folder mounts ../meteorpay-web at /frontend.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0

WORKDIR /app

# Only the manifest + lockfile first, so the dependency layer is cached.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY admin ./admin

# The named volume inherits this ownership when it is first created.
RUN mkdir -p /data && chown -R node:node /data /app

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]

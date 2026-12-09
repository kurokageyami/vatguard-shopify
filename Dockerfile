FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY extensions ./extensions

RUN mkdir -p /data

ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/data/vatguard.sqlite
ENV VIES_MODE=live
ENV BILLING_TEST=false

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "src/server.js"]

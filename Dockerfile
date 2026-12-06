FROM node:24-slim
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends gosu \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY backend ./backend
COPY frontend ./frontend
COPY licenses ./licenses

ENV HOST=0.0.0.0 PORT=8080 MEDSTOCK_DB=/app/data/medstock.sqlite
EXPOSE 8080

CMD ["sh", "-c", "mkdir -p /app/data && chown -R node:node /app/data && exec gosu node node backend/server.mjs"]

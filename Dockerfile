FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY backend ./backend
COPY frontend ./frontend
COPY licenses ./licenses
RUN mkdir /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 PORT=8080 MEDSTOCK_DB=/app/data/medstock.sqlite
EXPOSE 8080
CMD ["npm","start"]

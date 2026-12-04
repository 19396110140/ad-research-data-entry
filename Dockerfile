FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs spreadsheet.mjs worker.js schema.sql ./
COPY public ./public
RUN install -d -o node -g node /data
USER node
ENV HOST=0.0.0.0 PORT=8796 AD_DATABASE=/data/cases.sqlite
EXPOSE 8796
CMD ["node", "server.mjs"]

FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js ./server.js
COPY database.js ./database.js
COPY --from=build /app/frontend/dist ./frontend/dist

ENV NODE_ENV=production
ENV MUSE_PORT=8080

EXPOSE 8080

CMD ["npm", "start"]

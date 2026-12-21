FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Verify database.js is included in the build
RUN test -f /app/database.js

RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js ./server.js
COPY --from=build /app/database.js ./database.js
COPY --from=build /app/frontend/dist ./frontend/dist

# Verify runtime files before deployment
RUN test -f /app/server.js && test -f /app/database.js

ENV NODE_ENV=production
ENV MUSE_PORT=8080

EXPOSE 8080

CMD ["npm", "start"]

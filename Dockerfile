FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY api ./api
COPY scripts ./scripts
ENV NODE_ENV=production
CMD ["npm", "start"]

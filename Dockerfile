FROM node:22-bookworm-slim

WORKDIR /app

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# Chromium is only needed for the Kalodata job (KALODATA_MODE=live).
RUN npx playwright install --with-deps chromium

ENV HOST=0.0.0.0
ENV PORT=3000
ENV NITRO_HOST=0.0.0.0
ENV NITRO_PORT=3000
ENV NODE_ENV=production
ENV OPENBOT_SCHEDULER=on

EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]

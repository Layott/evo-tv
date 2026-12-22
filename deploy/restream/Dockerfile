# One image, three jobs: `node relay.mjs`, `node transcoder.mjs` or `node recorder.mjs`.
FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
# The recorder's S3 client. pnpm through corepack, pinned by packageManager; never npm.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --prod --frozen-lockfile && pnpm store prune
COPY *.mjs ./
USER node
CMD ["node", "relay.mjs"]

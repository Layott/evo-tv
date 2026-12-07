# One image, two jobs: `node relay.mjs` or `node transcoder.mjs`.
FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY *.mjs ./
USER node
CMD ["node", "relay.mjs"]

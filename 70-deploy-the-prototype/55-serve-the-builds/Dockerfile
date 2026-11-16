# The builds service (10-serve-the-builds.mjs): Node's own modules only, nothing to install.
FROM node:22-slim
WORKDIR /app
COPY 10-serve-the-builds.mjs .
USER node
CMD ["node", "10-serve-the-builds.mjs"]

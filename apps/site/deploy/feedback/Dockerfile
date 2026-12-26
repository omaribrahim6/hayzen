FROM node:22-alpine
WORKDIR /app
COPY server.mjs demand.mjs ./
RUN mkdir /app/counts && chown node:node /app/counts
USER node
EXPOSE 3001
CMD ["node", "server.mjs"]

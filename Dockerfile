FROM node:24-alpine
WORKDIR /app
# No dependencies to install. The secrets are mounted at run time, never built into the image.
COPY package.json light.mjs vacuum.mjs server.mjs ./
USER node
# Inside the container it has to listen on all interfaces; docker-compose.yml
# publishes the port on the host's loopback only.
ENV HOST=0.0.0.0 PORT=4100
EXPOSE 4100
CMD ["node", "server.mjs"]

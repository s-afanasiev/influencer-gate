FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev || true
COPY main.js assembly.js ./
COPY frame ./frame
COPY world ./world
COPY transport ./transport
COPY radar ./radar
COPY deals ./deals
COPY envoy ./envoy
COPY public ./public
ENV HOST=0.0.0.0
ENV PORT=4500
EXPOSE 4500
CMD ["node", "main.js"]

# syntax=docker/dockerfile:1

# ---------- Etapa 1 · build ----------
FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Vite congela las variables VITE_* en tiempo de build, no de arranque.
# Por defecto queda vacío => modo demo. En Docker lo normal es "/api/diagnose"
# y dejar que nginx haga de proxy hacia el backend.
ARG VITE_AI_ENDPOINT=""
ENV VITE_AI_ENDPOINT=$VITE_AI_ENDPOINT
RUN npm run build

# ---------- Etapa 2 · runtime ----------
FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1

CMD ["nginx", "-g", "daemon off;"]

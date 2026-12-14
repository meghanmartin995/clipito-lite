# Build context: the repository root (the build reads shared/tools.json).
FROM node:24.15.0-alpine3.23 AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci
COPY shared ./shared
COPY web ./web
ARG VITE_API_URL=
ENV VITE_API_URL=$VITE_API_URL
ARG VITE_SENTRY_DSN=
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
RUN cd web && npm run build

FROM nginx:1.29.4-alpine
RUN sed -i -E 's/listen( +)(\[::\]:)?80;/listen\1\25173;/' /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 5173

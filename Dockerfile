# syntax=docker/dockerfile:1

# --- deps: install node_modules once, cached by lockfile -------------------
FROM node:26-alpine AS deps
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN --mount=type=cache,target=/home/node/.npm,uid=1000,gid=1000 npm ci

# --- dev: Vite dev server, lint and type-check (source is bind-mounted) ----
FROM deps AS dev
COPY --chown=node:node . .
EXPOSE 5173
CMD ["npm", "run", "dev"]

# --- build: static production bundle ---------------------------------------
FROM dev AS build
RUN npm run build

# --- prod: unprivileged nginx serving the bundle on :8080 ------------------
FROM nginxinc/nginx-unprivileged:stable-alpine AS prod
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080

# syntax=docker/dockerfile:1
# Reverse proxy with its configuration baked in, so a server needs no repository files.
# HTTP by default; if /etc/nginx/certs/{fullchain,privkey}.pem are mounted it serves HTTPS and redirects HTTP.
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx-tls.conf /etc/nginx/nginx-tls.conf
COPY proxy_params /etc/nginx/proxy_params
COPY select-tls.sh /docker-entrypoint.d/05-select-tls.sh
RUN chmod +x /docker-entrypoint.d/05-select-tls.sh

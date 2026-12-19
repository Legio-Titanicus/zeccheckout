#!/bin/sh
if [ -s /etc/nginx/certs/fullchain.pem ] && [ -s /etc/nginx/certs/privkey.pem ]; then
  cp /etc/nginx/nginx-tls.conf /etc/nginx/conf.d/default.conf
  echo "reverse-proxy: TLS certificates found, serving HTTPS"
else
  echo "reverse-proxy: no certificates in /etc/nginx/certs, serving plain HTTP"
fi

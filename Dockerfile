FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY public /usr/share/nginx/html
COPY public/index.html /etc/nginx/index.html
COPY --chmod=755 tools/nginx-umami.sh /docker-entrypoint.d/40-umami.sh

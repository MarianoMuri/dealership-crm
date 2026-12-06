# Trabajo programado de backup (servicio aparte del hosting, con cron diario).
# pg_dump 17 copia servidores 17 o anteriores.
FROM postgres:17-alpine
RUN apk add --no-cache python3 openssl
WORKDIR /backup
COPY backup.sh subir_a_drive.py ./
USER postgres
CMD ["/backup/backup.sh"]

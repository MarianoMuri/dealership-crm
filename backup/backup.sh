#!/bin/sh
# Copia diaria de la base: pg_dump → verificación → cifrado AES-256 → Google Drive.
# Corre como trabajo programado (cron) del hosting, dentro de la red privada: la base no se expone a internet.
# Variables: DATABASE_URL, BACKUP_PASSPHRASE, GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REFRESH_TOKEN,
#            BACKUP_RETENTION_DAYS (opcional, 30), BACKUP_MENSUALES_ANIOS (opcional, 0 = siempre), BACKUP_CARPETA (opcional).
set -eu

: "${DATABASE_URL:?Falta DATABASE_URL}"
: "${BACKUP_PASSPHRASE:?Falta BACKUP_PASSPHRASE (sin ella las copias no se podrían abrir)}"
DIAS="${BACKUP_RETENTION_DAYS:-30}"
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT

NOMBRE="crm-$(TZ=America/Argentina/Buenos_Aires date +%Y-%m-%d-%H%M).dump"
echo "Copiando la base…"
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$DIR/$NOMBRE"

# La copia tiene que poder leerse y no estar vacía; si no, falla antes de subir nada.
pg_restore --list "$DIR/$NOMBRE" > /dev/null
TAMANIO=$(wc -c < "$DIR/$NOMBRE")
[ "$TAMANIO" -gt 5000 ] || { echo "La copia pesa $TAMANIO bytes: parece vacía. No se sube." >&2; exit 1; }

openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -in "$DIR/$NOMBRE" -out "$DIR/$NOMBRE.enc"
rm -f "$DIR/$NOMBRE"

python3 "$(dirname "$0")/subir_a_drive.py" "$DIR/$NOMBRE.enc" "$DIAS"

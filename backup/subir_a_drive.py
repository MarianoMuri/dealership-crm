#!/usr/bin/env python3
"""Sube una copia cifrada a Google Drive y aplica la retención.

Uso: subir_a_drive.py <archivo> <dias_a_conservar>

Retención:
- Diarias: se conservan las de los últimos <dias_a_conservar> días.
- Mensuales: la primera copia de cada mes se conserva SIEMPRE (historial por años).
  Con BACKUP_MENSUALES_ANIOS > 0 se borran las mensuales más viejas que esa cantidad de años.

Acceso OAuth como el propio usuario (las cuentas de servicio no pueden subir a un Drive personal),
con el permiso `drive.file`: la app solo ve lo que ella misma creó (su carpeta y sus copias).
Variables: GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REFRESH_TOKEN, BACKUP_CARPETA (opcional).
Solo usa la biblioteca estándar de Python.
"""
import datetime as dt
import json
import os
import sys
import urllib.parse
import urllib.request
import uuid

CARPETA = os.environ.get("BACKUP_CARPETA", "Backups CRM (automático)")
API = "https://www.googleapis.com/drive/v3/files"
SUBIDA = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name"


def peticion(metodo, url, datos=None, cabeceras=None):
    req = urllib.request.Request(url, data=datos, method=metodo, headers=cabeceras or {})
    with urllib.request.urlopen(req, timeout=120) as r:
        cuerpo = r.read()
        return json.loads(cuerpo) if cuerpo else {}


def token(env, http=peticion):
    datos = urllib.parse.urlencode({
        "client_id": env["GDRIVE_CLIENT_ID"], "client_secret": env["GDRIVE_CLIENT_SECRET"],
        "refresh_token": env["GDRIVE_REFRESH_TOKEN"], "grant_type": "refresh_token",
    }).encode()
    return http("POST", "https://oauth2.googleapis.com/token", datos, {"Content-Type": "application/x-www-form-urlencoded"})["access_token"]


def buscar(q, auth, http=peticion):
    url = API + "?" + urllib.parse.urlencode({"q": q, "fields": "files(id,name,createdTime)", "pageSize": 1000})
    return http("GET", url, None, auth)["files"]


def carpeta(auth, http=peticion):
    nombre = CARPETA.replace("'", "\\'")
    q = f"name = '{nombre}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
    existentes = buscar(q, auth, http)
    if existentes:
        return existentes[0]["id"]
    datos = json.dumps({"name": CARPETA, "mimeType": "application/vnd.google-apps.folder"}).encode()
    return http("POST", API + "?fields=id", datos, {**auth, "Content-Type": "application/json"})["id"]


def subir(ruta, id_carpeta, auth, http=peticion):
    limite = uuid.uuid4().hex
    meta = json.dumps({"name": os.path.basename(ruta), "parents": [id_carpeta]}).encode()
    with open(ruta, "rb") as f:
        contenido = f.read()
    cuerpo = (f"--{limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".encode() + meta
              + f"\r\n--{limite}\r\nContent-Type: application/octet-stream\r\n\r\n".encode() + contenido
              + f"\r\n--{limite}--".encode())
    return http("POST", SUBIDA, cuerpo, {**auth, "Content-Type": f"multipart/related; boundary={limite}"})


def a_borrar(archivos, dias, anios_mensuales=0, ahora=None):
    """Decide qué copias borrar: las diarias viejas, nunca la primera de cada mes (salvo que pase el límite en años)."""
    ahora = ahora or dt.datetime.now(dt.timezone.utc)
    corte = ahora - dt.timedelta(days=dias)
    copias = []
    for f in archivos:
        if f["name"].endswith(".dump.enc"):
            creado = dt.datetime.fromisoformat(f["createdTime"].replace("Z", "+00:00"))
            copias.append((creado, f))
    copias.sort(key=lambda x: x[0])
    mensuales = {}
    for creado, f in copias:
        mensuales.setdefault((creado.year, creado.month), f["id"])  # la primera de cada mes
    borrar = []
    for creado, f in copias:
        if creado >= corte:
            continue
        if f["id"] in mensuales.values():
            if anios_mensuales and creado < ahora - dt.timedelta(days=365 * anios_mensuales):
                borrar.append(f)
            continue
        borrar.append(f)
    return borrar


def limpiar(id_carpeta, dias, auth, http=peticion, ahora=None, anios_mensuales=0):
    """Aplica la retención. Solo se llama después de subir bien la copia de hoy."""
    archivos = buscar(f"'{id_carpeta}' in parents and trashed = false", auth, http)
    borradas = []
    for f in a_borrar(archivos, dias, anios_mensuales, ahora):
        http("DELETE", f"{API}/{f['id']}", None, auth)
        borradas.append(f["name"])
    return borradas


def main(argv, env=os.environ, http=peticion):
    ruta, dias = argv[1], int(argv[2])
    auth = {"Authorization": f"Bearer {token(env, http)}"}
    id_carpeta = carpeta(auth, http)
    subido = subir(ruta, id_carpeta, auth, http)
    print(f"Subido: {subido['name']}")
    anios = int(env.get("BACKUP_MENSUALES_ANIOS") or 0)
    for nombre in limpiar(id_carpeta, dias, auth, http, anios_mensuales=anios):
        print(f"Borrada (diaria de más de {dias} días): {nombre}")
    print("Copias mensuales: " + (f"se conservan {anios} años." if anios else "se conservan siempre."))


if __name__ == "__main__":
    faltan = [k for k in ("GDRIVE_CLIENT_ID", "GDRIVE_CLIENT_SECRET", "GDRIVE_REFRESH_TOKEN") if not os.environ.get(k)]
    if faltan:
        sys.exit("Faltan variables: " + ", ".join(faltan))
    main(sys.argv)

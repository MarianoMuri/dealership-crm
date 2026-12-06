"""Prueba de la subida y la limpieza contra un Drive simulado (python3 -m unittest)."""
import datetime as dt
import os
import tempfile
import unittest

import subir_a_drive as s


class DriveFalso:
    def __init__(self, archivos):
        self.archivos = archivos
        self.llamadas = []

    def __call__(self, metodo, url, datos=None, cabeceras=None):
        self.llamadas.append((metodo, url.split("?")[0]))
        if "oauth2" in url:
            return {"access_token": "tok"}
        if metodo == "GET" and "mimeType" in url:
            return {"files": []}  # todavía no hay carpeta
        if metodo == "GET":
            return {"files": self.archivos}
        if metodo == "POST" and "upload" in url:
            assert cabeceras["Authorization"] == "Bearer tok"
            assert b"crm-hoy.dump.enc" in datos and b"CONTENIDO" in datos
            return {"id": "nuevo", "name": "crm-hoy.dump.enc"}
        if metodo == "POST":
            return {"id": "carpeta1"}
        if metodo == "DELETE":
            return {}
        raise AssertionError(url)


class Pruebas(unittest.TestCase):
    def test_sube_crea_carpeta_y_borra_solo_lo_viejo_de_ella(self):
        ahora = dt.datetime.now(dt.timezone.utc)
        viejo = (ahora - dt.timedelta(days=40)).isoformat().replace("+00:00", "Z")
        reciente = (ahora - dt.timedelta(days=5)).isoformat().replace("+00:00", "Z")
        drive = DriveFalso([
            {"id": "a", "name": "crm-viejo.dump.enc", "createdTime": viejo},
            {"id": "b", "name": "crm-reciente.dump.enc", "createdTime": reciente},
            {"id": "c", "name": "otra-cosa.pdf", "createdTime": viejo},
        ])
        with tempfile.TemporaryDirectory() as d:
            ruta = os.path.join(d, "crm-hoy.dump.enc")
            with open(ruta, "wb") as f:
                f.write(b"CONTENIDO")
            env = {"GDRIVE_CLIENT_ID": "x", "GDRIVE_CLIENT_SECRET": "y", "GDRIVE_REFRESH_TOKEN": "z"}
            s.main(["", ruta, "30"], env=env, http=drive)
        borrados = [u for m, u in drive.llamadas if m == "DELETE"]
        self.assertEqual(borrados, [f"{s.API}/a"])
        metodos = [m for m, _ in drive.llamadas]
        self.assertLess(metodos.index("POST", 2), metodos.index("DELETE"))  # sube antes de borrar


if __name__ == "__main__":
    unittest.main()

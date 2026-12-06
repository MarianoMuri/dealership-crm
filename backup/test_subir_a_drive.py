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
        # dos copias del mismo día viejo: la primera es la mensual (queda), la segunda se borra
        dia_viejo = (ahora - dt.timedelta(days=40)).replace(hour=0, minute=0, second=0, microsecond=0)
        viejo2 = (dia_viejo + dt.timedelta(hours=23)).isoformat().replace("+00:00", "Z")
        drive = DriveFalso([
            {"id": "m", "name": "crm-mensual.dump.enc", "createdTime": (dia_viejo - dt.timedelta(days=dia_viejo.day - 1)).isoformat().replace("+00:00", "Z")},
            {"id": "a", "name": "crm-viejo.dump.enc", "createdTime": viejo2},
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


class Retencion(unittest.TestCase):
    def test_guarda_la_primera_de_cada_mes_para_siempre_y_las_diarias_30_dias(self):
        ahora = dt.datetime(2029, 6, 15, 6, tzinfo=dt.timezone.utc)
        archivos = []
        dia = dt.datetime(2026, 12, 1, 6, tzinfo=dt.timezone.utc)
        while dia <= ahora:  # una copia por día durante dos años y medio
            archivos.append({"id": dia.strftime("%Y%m%d"), "name": f"crm-{dia:%Y-%m-%d}.dump.enc", "createdTime": dia.isoformat()})
            dia += dt.timedelta(days=1)
        borrar = {f["id"] for f in s.a_borrar(archivos, 30, 0, ahora)}
        quedan = [f["id"] for f in archivos if f["id"] not in borrar]
        mensuales = [i for i in quedan if i.endswith("01") and i < "20290516"]
        self.assertEqual(len(mensuales), 30)  # dic 2026 a may 2029: una por mes, ninguna perdida
        self.assertIn("20261201", quedan)  # la más vieja sigue estando
        self.assertTrue(all(i in quedan for i in [f["id"] for f in archivos if f["id"] >= "20290516"]))
        self.assertNotIn("20290410", quedan)  # una diaria vieja que no es la primera del mes

    def test_con_limite_en_anios_borra_las_mensuales_mas_viejas(self):
        ahora = dt.datetime(2035, 12, 20, tzinfo=dt.timezone.utc)
        archivos = [{"id": str(a), "name": f"crm-{a}.dump.enc", "createdTime": f"{a}-01-01T06:00:00Z"} for a in range(2026, 2036)]
        borrar = [f["id"] for f in s.a_borrar(archivos, 30, 5, ahora)]
        self.assertEqual(borrar, ["2026", "2027", "2028", "2029", "2030"])


if __name__ == "__main__":
    unittest.main()

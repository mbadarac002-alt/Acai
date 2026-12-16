"""Pruebas de caja negra de la API: levantan el servidor real con una base temporal y lo llaman por HTTP.

Cada archivo de test (módulo) recibe su propio servidor y su propia base vacía, así que los archivos no se
pisan entre sí y nunca se toca la base real. Dentro de un archivo la base se comparte: cada test usa datos
propios (DNI y fechas distintos).
"""
import itertools
import os
import socket
import subprocess
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import requests

RAIZ = Path(__file__).resolve().parent.parent
USUARIO, CLAVE = "admin", "clave-de-prueba"

# Argentina no tiene horario de verano: UTC-3 todo el año (evita depender de tzdata en Windows).
HOY = datetime.now(timezone(timedelta(hours=-3))).date()


def hoy():
    return HOY.isoformat()


def dias_atras(n):
    return (HOY - timedelta(days=n)).isoformat()


def _puerto_libre():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Cliente:
    """requests con URL base. `admin=True` manda el usuario del panel; si no, va sin credenciales."""

    def __init__(self, base, admin):
        self.base = base
        self.s = requests.Session()
        if admin:
            self.s.auth = (USUARIO, CLAVE)

    def request(self, metodo, ruta, **kw):
        return self.s.request(metodo, self.base + ruta, timeout=15, **kw)

    def get(self, ruta, **kw):
        return self.request("GET", ruta, **kw)

    def post(self, ruta, **kw):
        return self.request("POST", ruta, **kw)

    def put(self, ruta, **kw):
        return self.request("PUT", ruta, **kw)

    def patch(self, ruta, **kw):
        return self.request("PATCH", ruta, **kw)

    def delete(self, ruta, **kw):
        return self.request("DELETE", ruta, **kw)


@pytest.fixture(scope="module")
def servidor(tmp_path_factory):
    carpeta = tmp_path_factory.mktemp("acai-db")
    puerto = _puerto_libre()
    entorno = {
        **os.environ,
        "PORT": str(puerto),
        "DB_PATH": str(carpeta / "acai-test.db"),
        "ADMIN_USER": USUARIO,
        "ADMIN_PASSWORD": CLAVE,
        # Las pruebas crean muchos pedidos desde la misma IP; los límites se prueban en test_protecciones.py.
        "LIMITE_PEDIDOS": "0",
        "LIMITE_CONSULTAS": "0",
    }
    # Sin servicios externos: los mails caen en una carpeta outbox junto a la base temporal.
    # La clave de la IA y la del webhook también se quitan: las pruebas nunca deben usar servicios reales.
    for var in ("SMTP_HOST", "RESEND_API_KEY", "TELEGRAM_BOT_TOKEN", "OWNER_EMAIL", "RAILWAY_VOLUME_MOUNT_PATH",
                "ANTHROPIC_API_KEY", "TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_WEBHOOK_URL", "RAILWAY_PUBLIC_DOMAIN",
                "IA_TOPE_TOKENS_MES", "IA_MAX_MENSAJES_HORA"):
        entorno.pop(var, None)
    log = open(carpeta / "servidor.log", "w", encoding="utf-8")
    proc = subprocess.Popen(
        ["node", "--disable-warning=ExperimentalWarning", "src/server.js"],
        cwd=RAIZ, env=entorno, stdout=log, stderr=subprocess.STDOUT,
    )
    base = f"http://127.0.0.1:{puerto}"
    limite = time.time() + 20
    while True:
        try:
            requests.get(base + "/", timeout=1)
            break
        except requests.ConnectionError:
            if proc.poll() is not None or time.time() > limite:
                proc.kill()
                log.close()
                pytest.fail("El servidor no arrancó:\n" + (carpeta / "servidor.log").read_text(encoding="utf-8"))
            time.sleep(0.1)
    yield base
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
    log.close()


@pytest.fixture(scope="module")
def anon(servidor):
    """Cliente sin credenciales (la parte pública y los chequeos de seguridad)."""
    return Cliente(servidor, admin=False)


@pytest.fixture(scope="module")
def api(servidor):
    """Cliente del propietario: las rutas van bajo /api/admin."""
    c = Cliente(servidor + "/api/admin", admin=True)
    return c


@pytest.fixture(scope="module")
def web(servidor):
    """Cliente del propietario para rutas fuera de /api/admin (/admin, /api-docs)."""
    return Cliente(servidor, admin=True)


CONFIG_BASE = {
    "precio_balde": 10000, "umbral_baldes": 20, "descuento_pct": 10, "hora_corte": "12:00", "email_propietario": "dueno@example.com",
    "precio_bowl_efectivo": 4000, "precio_bowl_transferencia": 4500, "precio_bowl_desde": "2025-01-01",
}


@pytest.fixture(scope="module")
def config(api):
    """Deja la configuración de siempre (balde $10.000, 10% desde 20 baldes, bowl 4000/4500) y la devuelve."""
    r = api.put("/config", json=CONFIG_BASE)
    assert r.status_code == 200, r.text
    return r.json()


_dnis = itertools.count(20000001)


@pytest.fixture
def dni():
    """Un DNI nuevo y válido (8 dígitos) por test."""
    return str(next(_dnis))


def pedido_valido(dni_, /, **cambios):
    base = {"nombre": "Ana Pérez", "dni": dni_, "direccion": "Calle 1 123", "telefono": "11 5555-1234", "cantidad": 2, "comentarios": ""}
    return {**base, **cambios}


def errores(r):
    """Los mensajes de error de una respuesta 4xx (la API siempre devuelve { errores: [...] })."""
    cuerpo = r.json()
    assert isinstance(cuerpo.get("errores"), list) and cuerpo["errores"], cuerpo
    return " | ".join(cuerpo["errores"])

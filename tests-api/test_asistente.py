"""Asistente de la propietaria como caja negra, SIN clave de IA (ninguna prueba llama a la IA ni a Telegram).

El comportamiento con la IA (cargas, confirmación, cortes) se prueba en Node con un modelo simulado (test/ia-*.test.js).
"""
import pytest

RUTAS = [
    ("GET", "/asistente/estado"),
    ("POST", "/asistente/mensaje"),
    ("GET", "/asistente/propuestas/no-existe"),
    ("POST", "/asistente/propuestas/no-existe/confirmar"),
    ("POST", "/asistente/propuestas/no-existe/cancelar"),
    ("GET", "/asistente/actividad"),
    ("GET", "/asistente/auditoria"),
]


def mensaje(texto):
    return {"mensajes": [{"role": "user", "content": texto}]}


@pytest.mark.parametrize("metodo,ruta", RUTAS)
def test_todo_el_asistente_exige_login(anon, metodo, ruta):
    assert anon.request(metodo, "/api/admin" + ruta).status_code == 401


def test_sin_clave_informa_que_no_esta_configurado(api):
    r = api.get("/asistente/estado")
    assert r.status_code == 200
    assert r.json()["configurado"] is False
    r = api.post("/asistente/mensaje", json=mensaje("¿cuánto vendimos ayer?"))
    assert r.status_code == 200
    assert "no está configurado" in r.json()["texto"]
    assert r.json()["propuestas"] == []


@pytest.mark.parametrize("cuerpo", [{}, {"mensajes": []}, mensaje("  "), mensaje("x" * 2001),
                                    {"mensajes": [{"role": "system", "content": "x"}]}])
def test_mensajes_invalidos(api, cuerpo):
    r = api.post("/asistente/mensaje", json=cuerpo)
    assert r.status_code == 400
    assert r.json()["errores"]


@pytest.mark.parametrize("metodo,ruta", RUTAS[2:5])
def test_una_propuesta_inexistente_da_404(api, metodo, ruta):
    r = api.request(metodo, ruta)
    assert r.status_code == 404
    assert r.json()["errores"]


def test_la_auditoria_registra_la_ejecucion_sin_datos_de_contacto(api):
    assert api.post("/asistente/mensaje", json=mensaje("llamá al 223 555-1234")).status_code == 200
    ultima = api.get("/asistente/auditoria").json()[0]
    assert (ultima["origen"], ultima["estado"], ultima["motivo"]) == ("panel", "error", "ia_no_configurada")
    assert "555-1234" not in ultima["mensaje"]
    actividad = api.get("/asistente/actividad?limite=1").json()[0]
    assert "555-1234" not in actividad["detalle"]


def test_la_auditoria_devuelve_como_maximo_20(api):
    for i in range(22):
        api.post("/asistente/mensaje", json=mensaje(f"consulta {i}"))
    lista = api.get("/asistente/auditoria").json()
    assert len(lista) == 20
    assert lista[0]["mensaje"] == "consulta 21"


def test_sin_clave_secreta_el_webhook_de_telegram_no_existe(anon):
    r = anon.post("/api/telegram/webhook", json={"update_id": 1})
    assert r.status_code == 404

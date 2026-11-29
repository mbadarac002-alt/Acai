"""Avisos de pedidos como caja negra (spec-avisos, INV-07). Sin servicios externos: el mail cae en la carpeta outbox."""
import time

from conftest import pedido_valido


def avisos_de(api, pedido_id):
    """Los avisos salen en segundo plano: se espera a que dejen de estar pendientes."""
    limite = time.time() + 10
    while True:
        filas = [a for a in api.get("/avisos").json() if a["pedido_id"] == pedido_id]
        if (filas and all(a["estado"] != "pendiente" for a in filas)) or time.time() > limite:
            return filas
        time.sleep(0.1)


def test_la_consulta_de_avisos_exige_login(anon):
    assert anon.get("/api/admin/avisos").status_code == 401


def test_un_pedido_deja_su_aviso_enviado_sin_datos_del_cliente(api, anon, config, dni):
    r = anon.post("/api/pedidos", json=pedido_valido(dni))
    assert r.status_code == 201, r.text
    filas = avisos_de(api, r.json()["pedido_id"])
    assert [(a["canal"], a["estado"], a["intentos"], a["motivo"]) for a in filas] == [("mail", "enviado", 1, "")]
    assert set(filas[0]) == {"id", "momento", "pedido_id", "canal", "estado", "intentos", "motivo"}


def test_un_pedido_rechazado_no_genera_avisos(api, anon, config, dni):
    antes = len(api.get("/avisos").json())
    assert anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=0)).status_code == 400
    assert len(api.get("/avisos").json()) == antes

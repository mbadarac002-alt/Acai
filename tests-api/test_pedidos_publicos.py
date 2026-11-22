"""Pedidos mayoristas desde la página pública: alta, precios, descuento por baldes del mes e historial por DNI."""
from datetime import date

import pytest

from conftest import dias_atras, errores, hoy, pedido_valido

pytestmark = pytest.mark.usefixtures("config")  # balde $10.000, 10% desde 20 baldes en el mes


def test_pedido_valido_se_registra(anon, dni):
    r = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=3))
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["pedido_id"] > 0
    assert p["cliente_nuevo"] is True
    assert (p["cantidad"], p["precio_unitario"], p["subtotal"], p["descuento_pct"], p["total"]) == (3, 10000, 30000, 0, 30000)
    assert p["baldes_acumulados"] == 3


def test_la_entrega_es_martes_o_viernes_y_no_en_el_pasado(anon, dni):
    p = anon.post("/api/pedidos", json=pedido_valido(dni)).json()
    entrega = date.fromisoformat(p["fecha_entrega"])
    assert entrega.weekday() in (1, 4)  # martes=1, viernes=4
    assert p["fecha_entrega"] >= hoy()
    assert (entrega - date.fromisoformat(hoy())).days <= 4


def test_primer_pedido_crea_cliente_y_el_segundo_lo_reconoce(api, anon, dni):
    primero = anon.post("/api/pedidos", json=pedido_valido(dni)).json()
    segundo = anon.post("/api/pedidos", json=pedido_valido(dni, direccion="Otra calle 999")).json()
    assert primero["cliente_nuevo"] is True and segundo["cliente_nuevo"] is False
    assert primero["cliente"]["id"] == segundo["cliente"]["id"]
    cliente = next(c for c in api.get("/clientes").json() if c["dni"] == dni)
    assert cliente["direccion"] == "Otra calle 999"  # los datos de contacto se actualizan
    assert cliente["pedidos"] == 2


def test_el_descuento_se_aplica_al_llegar_al_umbral(anon, dni):
    p = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=20)).json()
    assert p["descuento_pct"] == 10
    assert (p["subtotal"], p["descuento_monto"], p["total"]) == (200000, 20000, 180000)


def test_justo_debajo_del_umbral_no_hay_descuento(anon, dni):
    p = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=19)).json()
    assert p["descuento_pct"] == 0 and p["total"] == 190000


def test_los_baldes_se_acumulan_en_el_mes(anon, dni):
    a = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=15)).json()
    b = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=5)).json()
    assert a["descuento_pct"] == 0
    assert b["baldes_acumulados"] == 20 and b["descuento_pct"] == 10  # el pedido actual cuenta para llegar al umbral


def test_el_dni_se_normaliza_a_solo_numeros(anon, dni):
    con_puntos = f"{dni[:2]}.{dni[2:5]}.{dni[5:]}"
    p = anon.post("/api/pedidos", json=pedido_valido(con_puntos)).json()
    assert p["cliente"]["dni"] == dni


@pytest.mark.parametrize("cambio, mensaje", [
    ({"nombre": ""}, "nombre"),
    ({"nombre": "   "}, "nombre"),
    ({"dni": "123"}, "DNI"),
    ({"dni": "1234567890"}, "DNI"),
    ({"dni": "abcdefgh"}, "DNI"),
    ({"direccion": ""}, "dirección"),
    ({"telefono": "abc"}, "teléfono"),
    ({"telefono": "12"}, "teléfono"),
    ({"cantidad": 0}, "cantidad"),
    ({"cantidad": -2}, "cantidad"),
    ({"cantidad": 51}, "cantidad"),
    ({"cantidad": 2.5}, "cantidad"),
    ({"cantidad": "muchos"}, "cantidad"),
    ({"comentarios": "x" * 301}, "comentarios"),
])
def test_pedido_invalido_da_400(anon, dni, cambio, mensaje):
    r = anon.post("/api/pedidos", json=pedido_valido(dni, **cambio))
    assert r.status_code == 400
    assert mensaje.lower() in errores(r).lower()


def test_un_pedido_invalido_no_deja_nada_guardado(anon, dni):
    anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=0))
    assert anon.get("/api/mis-pedidos", params={"dni": dni}).json() == []


def test_se_acepta_el_maximo_de_baldes_y_comentario_de_300(anon, dni):
    r = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=50, comentarios="y" * 300))
    assert r.status_code == 201


def test_body_vacio_da_400_con_todos_los_errores(anon):
    r = anon.post("/api/pedidos", json={})
    assert r.status_code == 400
    assert len(r.json()["errores"]) >= 4


def test_mis_pedidos_devuelve_solo_los_del_dni(anon, dni):
    anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=1))
    anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=4))
    otro = str(int(dni) + 5000)
    anon.post("/api/pedidos", json=pedido_valido(otro, cantidad=9))
    filas = anon.get("/api/mis-pedidos", params={"dni": dni}).json()
    assert [f["cantidad"] for f in filas] == [4, 1]  # del más nuevo al más viejo
    assert {"id", "fecha_pedido", "total", "estado", "fecha_entrega"} <= set(filas[0])
    assert all("dni" not in f and "nombre" not in f for f in filas)  # no expone datos personales


def test_mis_pedidos_con_filtro_de_fechas(anon, dni):
    anon.post("/api/pedidos", json=pedido_valido(dni))
    solo = lambda **p: anon.get("/api/mis-pedidos", params={"dni": dni, **p})
    assert len(solo(desde=hoy(), hasta=hoy()).json()) == 1
    assert solo(hasta=dias_atras(1)).json() == []
    assert solo(desde=hoy()).json() != []


@pytest.mark.parametrize("params", [
    {"dni": "1"}, {"dni": ""}, {},
    {"dni": "30123456", "desde": "ayer"},
    {"dni": "30123456", "desde": "2025-05-02", "hasta": "2025-05-01"},
])
def test_mis_pedidos_invalido_da_400(anon, params):
    assert anon.get("/api/mis-pedidos", params=params).status_code == 400


@pytest.mark.xfail(reason="Falla conocida: el servidor acepta fechas imposibles como 2025-02-30 (Date.parse las acepta); en caja sí se rechazan.", strict=True)
def test_mis_pedidos_rechaza_fechas_que_no_existen(anon):
    assert anon.get("/api/mis-pedidos", params={"dni": "30123456", "hasta": "2025-02-30"}).status_code == 400


def test_mis_pedidos_de_un_dni_sin_pedidos_es_lista_vacia(anon):
    assert anon.get("/api/mis-pedidos", params={"dni": "99999999"}).json() == []


def test_el_pedido_guarda_el_precio_del_momento(api, anon, dni):
    p = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=1)).json()
    from conftest import CONFIG_BASE
    api.put("/config", json={**CONFIG_BASE, "precio_balde": 99999})
    try:
        fila = anon.get("/api/mis-pedidos", params={"dni": dni}).json()[0]
        assert fila["precio_unitario"] == 10000 and fila["total"] == p["total"]
    finally:
        api.put("/config", json=CONFIG_BASE)

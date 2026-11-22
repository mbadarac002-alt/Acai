"""Pedidos mayoristas en el panel: listado con filtros, estados, cobro, corrección, eliminación y clientes."""
import pytest

from conftest import errores, hoy, pedido_valido

pytestmark = pytest.mark.usefixtures("config")


def crear(anon, dni, **cambios):
    r = anon.post("/api/pedidos", json=pedido_valido(dni, **cambios))
    assert r.status_code == 201, r.text
    return r.json()


def cobrar(api, pedido, efectivo, transferencia):
    return api.patch(f"/pedidos/{pedido['pedido_id']}", json={"estado": "cobrado", "pago_efectivo": efectivo, "pago_transferencia": transferencia})


def fila(api, pedido, **params):
    return next((f for f in api.get("/pedidos", params=params).json() if f["id"] == pedido["pedido_id"]), None)


def test_el_pedido_nuevo_aparece_con_los_datos_del_cliente(api, anon, dni):
    p = crear(anon, dni, nombre="Beto Gómez", cantidad=4)
    f = fila(api, p)
    assert f["estado"] == "recibido"
    assert (f["nombre"], f["dni"], f["cantidad"], f["total"]) == ("Beto Gómez", dni, 4, 40000)
    assert f["telefono"] and f["direccion"]


def test_flujo_de_estados_hasta_cobrado(api, anon, dni):
    p = crear(anon, dni, cantidad=3)  # total 30000
    pid = p["pedido_id"]
    for estado in ("en_proceso", "entregado", "recibido"):  # se puede ir y volver mientras no esté cobrado
        assert api.patch(f"/pedidos/{pid}", json={"estado": estado}).json() == {"ok": True}
        assert fila(api, p)["estado"] == estado
    assert cobrar(api, p, 20000, 10000).status_code == 200
    f = fila(api, p)
    assert (f["estado"], f["pago_efectivo"], f["pago_transferencia"]) == ("cobrado", 20000, 10000)
    assert f["fecha_cobro"].startswith(hoy())


def test_cobrado_es_final(api, anon, dni):
    p = crear(anon, dni, cantidad=1)
    cobrar(api, p, 10000, 0)
    r = api.patch(f"/pedidos/{p['pedido_id']}", json={"estado": "entregado"})
    assert r.status_code == 409
    assert "cobrado" in errores(r).lower()
    assert fila(api, p)["estado"] == "cobrado"


@pytest.mark.parametrize("efectivo, transferencia", [(0, 0), (5000, 4000), (6000, 5000), (-100, 10100), ("x", 10000)])
def test_cobro_que_no_suma_el_total_da_400(api, anon, dni, efectivo, transferencia):
    p = crear(anon, dni, cantidad=1)  # total 10000
    r = cobrar(api, p, efectivo, transferencia)
    assert r.status_code == 400
    assert fila(api, p)["estado"] == "recibido"  # no cambió nada


def test_cobro_con_un_solo_medio_de_pago(api, anon, dni):
    p = crear(anon, dni, cantidad=1)
    r = api.patch(f"/pedidos/{p['pedido_id']}", json={"estado": "cobrado", "pago_transferencia": 10000})  # el efectivo se omite
    assert r.status_code == 200
    f = fila(api, p)
    assert (f["pago_efectivo"], f["pago_transferencia"]) == (0, 10000)


def test_estado_invalido_da_400(api, anon, dni):
    p = crear(anon, dni)
    for body in ({"estado": "volando"}, {}, {"estado": ""}):
        assert api.patch(f"/pedidos/{p['pedido_id']}", json=body).status_code == 400


def test_pedido_inexistente_da_404(api):
    assert api.patch("/pedidos/9999999", json={"estado": "entregado"}).status_code == 404
    assert api.patch("/pedidos/9999999/cobro", json={"pago_efectivo": 1}).status_code == 404
    assert api.delete("/pedidos/9999999").status_code == 404


def test_corregir_cobro(api, anon, dni):
    p = crear(anon, dni, cantidad=2)  # 20000
    pid = p["pedido_id"]
    assert api.patch(f"/pedidos/{pid}/cobro", json={"pago_efectivo": 20000}).status_code == 409  # todavía no está cobrado
    cobrar(api, p, 20000, 0)
    assert api.patch(f"/pedidos/{pid}/cobro", json={"pago_efectivo": 5000, "pago_transferencia": 5000}).status_code == 400
    assert api.patch(f"/pedidos/{pid}/cobro", json={"pago_efectivo": 8000, "pago_transferencia": 12000}).status_code == 200
    f = fila(api, p)
    assert (f["estado"], f["pago_efectivo"], f["pago_transferencia"]) == ("cobrado", 8000, 12000)
    assert f["cobro_corregido_en"]


def test_eliminar_es_borrado_logico(api, anon, dni):
    p = crear(anon, dni, cantidad=2)
    pid = p["pedido_id"]
    assert api.delete(f"/pedidos/{pid}").status_code == 200
    assert fila(api, p) is None  # ya no figura en el listado normal
    assert fila(api, p, eliminados="solo") is not None
    assert fila(api, p, eliminados="todos") is not None
    assert anon.get("/api/mis-pedidos", params={"dni": dni}).json() == []  # el cliente tampoco lo ve
    assert api.delete(f"/pedidos/{pid}").status_code == 404  # no se elimina dos veces
    assert api.patch(f"/pedidos/{pid}", json={"estado": "entregado"}).status_code == 404


def test_un_pedido_eliminado_no_cuenta_para_el_descuento(anon, api, dni):
    a = crear(anon, dni, cantidad=15)
    api.delete(f"/pedidos/{a['pedido_id']}")
    b = crear(anon, dni, cantidad=5)
    assert b["baldes_acumulados"] == 5 and b["descuento_pct"] == 0


def test_filtros_del_listado(api, anon, dni):
    p = crear(anon, dni, nombre="Zoé Ñandú", cantidad=20, comentarios="Dejar con el portero")  # con descuento
    q = crear(anon, str(int(dni) + 7000), nombre="Otro Cliente", cantidad=1)
    api.patch(f"/pedidos/{p['pedido_id']}", json={"estado": "entregado"})

    assert fila(api, p, estado="entregado") and not fila(api, q, estado="entregado")
    assert fila(api, q, estado="recibido") and not fila(api, p, estado="recibido")
    assert fila(api, p, dni=dni[2:6])  # contiene estos números
    assert not fila(api, q, dni=dni[2:6])
    assert fila(api, p, nombre="zoe nandu")  # sin mayúsculas ni acentos
    assert not fila(api, q, nombre="zoe nandu")
    assert fila(api, p, comentario="PORTERO")
    assert not fila(api, q, comentario="portero")
    assert fila(api, p, descuento="con") and not fila(api, q, descuento="con")
    assert fila(api, q, descuento="sin") and not fila(api, p, descuento="sin")
    assert fila(api, p, desde=hoy(), hasta=hoy())
    assert not fila(api, p, desde="2000-01-01", hasta="2000-12-31")
    assert fila(api, p, entrega_desde=p["fecha_entrega"], entrega_hasta=p["fecha_entrega"])
    assert not fila(api, p, entrega_desde="2000-01-01", entrega_hasta="2000-01-02")


@pytest.mark.parametrize("params", [
    {"estado": "nada"}, {"descuento": "quizas"}, {"eliminados": "a_veces"},
    {"desde": "hoy"}, {"entrega_desde": "x"},
    {"desde": "2025-05-02", "hasta": "2025-05-01"},
    {"entrega_desde": "2025-05-02", "entrega_hasta": "2025-05-01"},
])
def test_filtros_invalidos_dan_400(api, params):
    assert api.get("/pedidos", params=params).status_code == 400


@pytest.mark.xfail(reason="Falla conocida: el servidor acepta fechas imposibles como 2025-02-31 (Date.parse las acepta); en caja sí se rechazan.", strict=True)
def test_filtros_rechazan_fechas_que_no_existen(api):
    assert api.get("/pedidos", params={"hasta": "2025-02-31"}).status_code == 400


def test_el_listado_va_del_mas_nuevo_al_mas_viejo(api, anon, dni):
    a = crear(anon, dni)
    b = crear(anon, dni)
    ids = [f["id"] for f in api.get("/pedidos").json()]
    assert ids.index(b["pedido_id"]) < ids.index(a["pedido_id"])


def test_clientes_con_sus_totales(api, anon, dni):
    crear(anon, dni, nombre="Carla Díaz", cantidad=3)
    crear(anon, dni, nombre="Carla Díaz", cantidad=4)
    eliminado = crear(anon, dni, cantidad=10)
    api.delete(f"/pedidos/{eliminado['pedido_id']}")
    c = next(c for c in api.get("/clientes").json() if c["dni"] == dni)
    assert c["pedidos"] == 2  # el eliminado no cuenta
    assert c["baldes_totales"] == 7 and c["baldes_mes"] == 7
    assert c["facturado"] == 70000

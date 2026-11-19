"""Delivery: pedidos a domicilio de potes de ½ kilo y de 1 kilo (alta, ajuste, edición, estados, cobro, resumen)."""
import pytest

from conftest import CONFIG_BASE, errores, hoy

POTES = {"precio_pote_medio": 6000, "precio_pote_kilo": 11000}


@pytest.fixture(scope="module", autouse=True)
def precios_de_potes(api):
    """Potes de ½ kilo a $6.000 y de 1 kilo a $11.000."""
    r = api.put("/config", json={**CONFIG_BASE, **POTES})
    assert r.status_code == 200, r.text


def pedido(dni_, /, **cambios):
    base = {"dni": dni_, "nombre": "Ana Pérez", "direccion": "Calle 1 123", "telefono": "11 5555-1234",
            "potes_medio": 2, "potes_kilo": 1, "fecha_entrega": "2030-01-10", "observaciones": "Tocar timbre 2B"}
    return {**base, **cambios}


def crear(api, dni, **cambios):
    r = api.post("/delivery/pedidos", json=pedido(dni, **cambios))
    assert r.status_code == 201, r.text
    return r.json()


def cobrar(api, p, efectivo=None, transferencia=None):
    body = {"estado": "cobrado"}
    if efectivo is not None:
        body["pago_efectivo"] = efectivo
    if transferencia is not None:
        body["pago_transferencia"] = transferencia
    return api.patch(f"/delivery/pedidos/{p['id']}", json=body)


def en_lista(api, p, **params):
    return next((f for f in api.get("/delivery/pedidos", params=params).json() if f["id"] == p["id"]), None)


def resumen_hoy(api):
    return api.get("/caja/resumen", params={"desde": hoy(), "hasta": hoy()}).json()["periodos"][0]


# ---------- Alta ----------

def test_alta_calcula_subtotal_y_total_y_congela_los_precios(api, dni):
    p = crear(api, dni)
    assert (p["potes_medio"], p["potes_kilo"]) == (2, 1)
    assert (p["precio_medio"], p["precio_kilo"]) == (6000, 11000)
    assert (p["subtotal"], p["total"]) == (23000, 23000)  # 2 × 6000 + 1 × 11000
    assert p["estado"] == "recibido"
    assert (p["ajuste_tipo"], p["ajuste_monto"]) == (None, 0)
    assert (p["pago_efectivo"], p["pago_transferencia"], p["fecha_cobro"]) == (0, 0, None)
    assert p["fecha_entrega"] == "2030-01-10" and p["observaciones"] == "Tocar timbre 2B"
    assert p["creado_en"] and p["eliminado_en"] is None


def test_un_total_enviado_se_ignora(api, dni):
    assert crear(api, dni, total=1)["total"] == 23000


def test_alta_con_un_solo_tipo_de_pote(api, dni):
    assert crear(api, dni, potes_medio=3, potes_kilo=0)["total"] == 18000
    assert crear(api, dni, potes_medio="", potes_kilo=2)["total"] == 22000  # vacío = 0
    assert crear(api, dni, potes_medio=50, potes_kilo=50)["subtotal"] == 850000  # el máximo


def test_las_fechas_pasadas_y_futuras_se_aceptan(api, dni):
    assert api.post("/delivery/pedidos", json=pedido(dni, fecha_entrega="2020-05-05")).status_code == 201
    assert api.post("/delivery/pedidos", json=pedido(dni, fecha_entrega="2999-05-05")).status_code == 201


@pytest.mark.parametrize("cambio, mensaje", [
    ({"nombre": ""}, "nombre"),
    ({"dni": "123"}, "DNI"),
    ({"dni": "1234567890"}, "DNI"),
    ({"direccion": "  "}, "dirección"),
    ({"telefono": "abc"}, "teléfono"),
    ({"potes_medio": 0, "potes_kilo": 0}, "al menos un pote"),
    ({"potes_medio": "", "potes_kilo": ""}, "al menos un pote"),
    ({"potes_medio": -1}, "½ kilo"),
    ({"potes_medio": 51}, "½ kilo"),
    ({"potes_kilo": 1.5}, "1 kilo"),
    ({"potes_kilo": "dos"}, "1 kilo"),
    ({"fecha_entrega": ""}, "fecha de entrega"),
    ({"fecha_entrega": "mañana"}, "fecha de entrega"),
    ({"fecha_entrega": "2030-02-30"}, "fecha de entrega"),
    ({"observaciones": "x" * 301}, "observaciones"),
])
def test_alta_invalida_da_400(api, dni, cambio, mensaje):
    r = api.post("/delivery/pedidos", json=pedido(dni, **cambio))
    assert r.status_code == 400
    assert mensaje.lower() in errores(r).lower()
    assert api.get("/delivery/pedidos", params={"dni": dni}).json() == []  # no quedó nada guardado


def test_body_vacio_da_400(api):
    assert api.post("/delivery/pedidos", json={}).status_code == 400


# ---------- Ajuste (descuento o cargo) ----------

def test_descuento(api, dni):
    p = crear(api, dni, ajuste_tipo="descuento", ajuste_monto=3000, ajuste_motivo="Cliente frecuente")
    assert (p["subtotal"], p["ajuste_tipo"], p["ajuste_monto"], p["total"]) == (23000, "descuento", 3000, 20000)
    assert p["ajuste_motivo"] == "Cliente frecuente"


def test_cargo(api, dni):
    p = crear(api, dni, ajuste_tipo="cargo", ajuste_monto=1500, ajuste_motivo="Envío lejano")
    assert (p["subtotal"], p["total"]) == (23000, 24500)


def test_descuento_igual_al_subtotal_deja_el_pedido_en_cero(api, dni):
    p = crear(api, dni, ajuste_tipo="descuento", ajuste_monto=23000, ajuste_motivo="Regalo")
    assert p["total"] == 0


def test_descuento_mayor_al_subtotal_da_400(api, dni):
    r = api.post("/delivery/pedidos", json=pedido(dni, ajuste_tipo="descuento", ajuste_monto=23001, ajuste_motivo="x"))
    assert r.status_code == 400 and "subtotal" in errores(r).lower()


@pytest.mark.parametrize("ajuste", [
    {"ajuste_tipo": "descuento"},                                                   # falta monto y motivo
    {"ajuste_monto": 500},                                                          # falta tipo y motivo
    {"ajuste_motivo": "solo motivo"},                                               # falta tipo y monto
    {"ajuste_tipo": "regalo", "ajuste_monto": 500, "ajuste_motivo": "x"},           # tipo inválido
    {"ajuste_tipo": "descuento", "ajuste_monto": 0, "ajuste_motivo": "x"},          # monto 0
    {"ajuste_tipo": "cargo", "ajuste_monto": -5, "ajuste_motivo": "x"},             # monto negativo
    {"ajuste_tipo": "cargo", "ajuste_monto": "mucho", "ajuste_motivo": "x"},
    {"ajuste_tipo": "cargo", "ajuste_monto": 500, "ajuste_motivo": ""},             # sin motivo
    {"ajuste_tipo": "cargo", "ajuste_monto": 500, "ajuste_motivo": "m" * 101},      # motivo largo
])
def test_ajuste_invalido_da_400(api, dni, ajuste):
    r = api.post("/delivery/pedidos", json=pedido(dni, **ajuste))
    assert r.status_code == 400
    errores(r)


# ---------- Cliente (autocompletar) ----------

def test_autocompletar_trae_los_datos_del_ultimo_pedido(api, dni):
    crear(api, dni, nombre="Primero", direccion="Vieja 1")
    crear(api, dni, nombre="Segundo", direccion="Nueva 2", telefono="223 444-5555")
    c = api.get(f"/delivery/clientes/{dni}").json()
    assert c == {"dni": dni, "nombre": "Segundo", "direccion": "Nueva 2", "telefono": "223 444-5555"}


def test_autocompletar_descarta_lo_que_no_son_numeros(api, dni):
    crear(api, dni)
    assert api.get(f"/delivery/clientes/{dni[:2]}.{dni[2:5]}.{dni[5:]}").status_code == 200


def test_autocompletar_errores(api):
    assert api.get("/delivery/clientes/123").status_code == 400
    assert api.get("/delivery/clientes/abcdefgh").status_code == 400
    assert api.get("/delivery/clientes/99999999").status_code == 404


def test_los_clientes_de_delivery_son_independientes_de_los_mayoristas(api, anon, dni):
    from conftest import pedido_valido
    anon.post("/api/pedidos", json=pedido_valido(dni))
    assert api.get(f"/delivery/clientes/{dni}").status_code == 404
    assert api.get("/clientes").json() and all(c["dni"] != "" for c in api.get("/clientes").json())


# ---------- Listado ----------

def test_listado_con_filtros(api, dni):
    a = crear(api, dni, nombre="Zoé Ñandú", fecha_entrega="2031-03-01")
    b = crear(api, str(int(dni) + 4000), nombre="Otro Cliente", fecha_entrega="2031-03-05")
    api.patch(f"/delivery/pedidos/{a['id']}", json={"estado": "entregado"})

    assert en_lista(api, a, estado="entregado") and not en_lista(api, b, estado="entregado")
    assert en_lista(api, b, estado="recibido") and not en_lista(api, a, estado="recibido")
    assert en_lista(api, a, dni=dni[2:6]) and not en_lista(api, b, dni=dni[2:6])
    assert en_lista(api, a, nombre="zoe nandu") and not en_lista(api, b, nombre="zoe nandu")  # sin mayúsculas ni acentos
    assert en_lista(api, a, desde="2031-03-01", hasta="2031-03-01") and not en_lista(api, b, desde="2031-03-01", hasta="2031-03-01")
    assert not en_lista(api, a, desde="2031-03-02")
    ids = [f["id"] for f in api.get("/delivery/pedidos", params={"desde": "2031-03-01", "hasta": "2031-03-05"}).json()]
    assert ids.index(b["id"]) < ids.index(a["id"])  # fecha de entrega descendente


@pytest.mark.parametrize("params", [
    {"estado": "en_proceso"}, {"estado": "xx"}, {"eliminados": "a_veces"},
    {"desde": "hoy"}, {"hasta": "2030-02-30"}, {"desde": "2030-05-02", "hasta": "2030-05-01"},
])
def test_listado_invalido_da_400(api, params):
    assert api.get("/delivery/pedidos", params=params).status_code == 400


# ---------- Edición ----------

def test_editar_recalcula_y_no_cambia_el_estado(api, dni):
    p = crear(api, dni)
    api.patch(f"/delivery/pedidos/{p['id']}", json={"estado": "entregado"})
    r = api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni, potes_medio=1, potes_kilo=0, direccion="Calle 1 125", observaciones="Portón verde"))
    assert r.status_code == 200, r.text
    n = r.json()
    assert (n["subtotal"], n["total"], n["direccion"], n["observaciones"]) == (6000, 6000, "Calle 1 125", "Portón verde")
    assert n["estado"] == "entregado"
    assert n["actualizado_en"]


def test_editar_puede_agregar_o_cambiar_el_ajuste(api, dni):
    p = crear(api, dni)
    n = api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni, ajuste_tipo="descuento", ajuste_monto=1000, ajuste_motivo="Promo")).json()
    assert n["total"] == 22000
    n = api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni)).json()  # sin ajuste: lo saca
    assert (n["ajuste_tipo"], n["total"]) == (None, 23000)


def test_editar_conserva_los_precios_con_los_que_se_cargo(api, dni):
    p = crear(api, dni, potes_medio=1, potes_kilo=0)  # 6000
    api.put("/config", json={**CONFIG_BASE, "precio_pote_medio": 9000})
    try:
        n = api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni, potes_medio=2, potes_kilo=0)).json()
        assert (n["precio_medio"], n["total"]) == (6000, 12000)  # con el precio viejo, no con el de hoy
        assert crear(api, dni, potes_medio=1, potes_kilo=0)["total"] == 9000  # un pedido nuevo usa el vigente
    finally:
        api.put("/config", json={**CONFIG_BASE, **POTES})


def test_editar_no_permite_un_pedido_cobrado(api, dni):
    p = crear(api, dni)
    cobrar(api, p, 23000, 0)
    r = api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni, potes_medio=1))
    assert r.status_code == 409 and "cobrado" in errores(r).lower()


def test_editar_invalido_inexistente_o_eliminado(api, dni):
    p = crear(api, dni)
    assert api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni, potes_medio=0, potes_kilo=0)).status_code == 400
    assert api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni, ajuste_tipo="descuento", ajuste_monto=99999, ajuste_motivo="x")).status_code == 400
    assert api.put("/delivery/pedidos/9999999", json=pedido(dni)).status_code == 404
    assert api.put("/delivery/pedidos/abc", json=pedido(dni)).status_code == 404
    api.delete(f"/delivery/pedidos/{p['id']}", json={"motivo": "x"})
    assert api.put(f"/delivery/pedidos/{p['id']}", json=pedido(dni)).status_code == 404


def test_editar_el_dni_cambia_de_cliente(api, dni):
    otro = str(int(dni) + 9000)
    p = crear(api, dni)
    n = api.put(f"/delivery/pedidos/{p['id']}", json=pedido(otro, nombre="Otra Persona")).json()
    assert n["dni"] == otro
    assert api.get(f"/delivery/clientes/{otro}").json()["nombre"] == "Otra Persona"


def test_corregir_un_pedido_viejo_no_pisa_los_datos_del_mas_nuevo(api, dni):
    viejo = crear(api, dni, nombre="Dato Viejo")
    crear(api, dni, nombre="Dato Nuevo")
    api.put(f"/delivery/pedidos/{viejo['id']}", json=pedido(dni, nombre="Viejo Corregido"))
    assert api.get(f"/delivery/clientes/{dni}").json()["nombre"] == "Dato Nuevo"


# ---------- Estados y cobro ----------

def test_estados_hasta_cobrado(api, dni):
    p = crear(api, dni)  # 23000
    for estado in ("entregado", "recibido", "entregado"):
        r = api.patch(f"/delivery/pedidos/{p['id']}", json={"estado": estado})
        assert r.status_code == 200 and r.json()["estado"] == estado
    r = cobrar(api, p, 15000, 8000)
    assert r.status_code == 200, r.text
    c = r.json()
    assert (c["estado"], c["pago_efectivo"], c["pago_transferencia"]) == ("cobrado", 15000, 8000)
    assert c["fecha_cobro"].startswith(hoy())


def test_cobrado_es_final(api, dni):
    p = crear(api, dni)
    cobrar(api, p, 23000)
    r = api.patch(f"/delivery/pedidos/{p['id']}", json={"estado": "entregado"})
    assert r.status_code == 409
    assert api.patch(f"/delivery/pedidos/{p['id']}", json={"estado": "cobrado", "pago_efectivo": 23000}).status_code == 409


def test_cobro_con_un_solo_medio_de_pago(api, dni):
    a = cobrar(api, crear(api, dni), efectivo=23000).json()
    b = cobrar(api, crear(api, dni), transferencia=23000).json()
    assert (a["pago_efectivo"], a["pago_transferencia"]) == (23000, 0)
    assert (b["pago_efectivo"], b["pago_transferencia"]) == (0, 23000)


@pytest.mark.parametrize("efectivo, transferencia", [(None, None), (0, 0), (10000, 10000), (23000, 1), (-1000, 24000), ("x", 23000)])
def test_cobro_que_no_suma_el_total_da_400(api, dni, efectivo, transferencia):
    p = crear(api, dni)
    assert cobrar(api, p, efectivo, transferencia).status_code == 400
    assert en_lista(api, p)["estado"] == "recibido"  # no cambió nada


def test_los_montos_con_otro_estado_se_ignoran(api, dni):
    p = crear(api, dni)
    n = api.patch(f"/delivery/pedidos/{p['id']}", json={"estado": "entregado", "pago_efectivo": 999}).json()
    assert (n["estado"], n["pago_efectivo"], n["fecha_cobro"]) == ("entregado", 0, None)


def test_pedido_de_total_cero_se_cobra_sin_montos(api, dni):
    p = crear(api, dni, ajuste_tipo="descuento", ajuste_monto=23000, ajuste_motivo="Regalo")
    r = cobrar(api, p)
    assert r.status_code == 200 and r.json()["estado"] == "cobrado"
    assert cobrar(api, crear(api, dni, ajuste_tipo="descuento", ajuste_monto=23000, ajuste_motivo="Regalo"), 100).status_code == 400


def test_estado_invalido_o_pedido_inexistente(api, dni):
    p = crear(api, dni)
    for body in ({"estado": "en_proceso"}, {"estado": "volando"}, {}, {"estado": ""}):
        assert api.patch(f"/delivery/pedidos/{p['id']}", json=body).status_code == 400
    assert api.patch("/delivery/pedidos/9999999", json={"estado": "entregado"}).status_code == 404
    assert api.patch("/delivery/pedidos/abc", json={"estado": "entregado"}).status_code == 404


def test_corregir_cobro(api, dni):
    p = crear(api, dni)
    assert api.patch(f"/delivery/pedidos/{p['id']}/cobro", json={"pago_efectivo": 23000}).status_code == 409  # todavía no cobrado
    c = cobrar(api, p, 23000, 0).json()
    assert api.patch(f"/delivery/pedidos/{p['id']}/cobro", json={"pago_efectivo": 1, "pago_transferencia": 1}).status_code == 400
    r = api.patch(f"/delivery/pedidos/{p['id']}/cobro", json={"pago_efectivo": 8000, "pago_transferencia": 15000})
    assert r.status_code == 200, r.text
    n = r.json()
    assert (n["estado"], n["pago_efectivo"], n["pago_transferencia"]) == ("cobrado", 8000, 15000)
    assert n["cobro_corregido_en"]
    assert n["fecha_cobro"] == c["fecha_cobro"]  # la fecha de cobro no cambia


def test_no_hay_cobro_que_corregir_en_un_pedido_de_total_cero(api, dni):
    p = crear(api, dni, ajuste_tipo="descuento", ajuste_monto=23000, ajuste_motivo="Regalo")
    cobrar(api, p)
    assert api.patch(f"/delivery/pedidos/{p['id']}/cobro", json={"pago_efectivo": 0}).status_code == 409


def test_corregir_cobro_inexistente(api):
    assert api.patch("/delivery/pedidos/9999999/cobro", json={"pago_efectivo": 1}).status_code == 404


# ---------- Eliminar ----------

def test_eliminar_exige_motivo_y_es_logico(api, dni):
    p = crear(api, dni)
    assert api.delete(f"/delivery/pedidos/{p['id']}").status_code == 400
    assert api.delete(f"/delivery/pedidos/{p['id']}", json={"motivo": "   "}).status_code == 400
    r = api.delete(f"/delivery/pedidos/{p['id']}", json={"motivo": "Lo cargué dos veces"})
    assert r.status_code == 200
    assert r.json()["eliminado_en"] and r.json()["motivo_eliminacion"] == "Lo cargué dos veces"
    assert en_lista(api, p) is None
    assert en_lista(api, p, eliminados="solo") and en_lista(api, p, eliminados="todos")
    assert api.delete(f"/delivery/pedidos/{p['id']}", json={"motivo": "otra vez"}).status_code == 404
    assert api.patch(f"/delivery/pedidos/{p['id']}", json={"estado": "entregado"}).status_code == 404


def test_se_puede_eliminar_un_pedido_cobrado(api, dni):
    p = crear(api, dni)
    cobrar(api, p, 23000)
    assert api.delete(f"/delivery/pedidos/{p['id']}", json={"motivo": "Cargado mal"}).status_code == 200


def test_eliminar_inexistente(api):
    assert api.delete("/delivery/pedidos/9999999", json={"motivo": "x"}).status_code == 404


# ---------- Resumen de caja ----------

def test_el_resumen_suma_los_pedidos_de_delivery_cobrados(api, dni):
    antes = resumen_hoy(api)
    p = crear(api, dni, ajuste_tipo="descuento", ajuste_monto=3000, ajuste_motivo="Promo")  # total 20000
    assert resumen_hoy(api)["delivery"]["total"] == antes["delivery"]["total"]  # sin cobrar no suma
    cobrar(api, p, 12000, 8000)
    d = resumen_hoy(api)["delivery"]
    a = antes["delivery"]
    assert d["total"] == a["total"] + 20000
    assert (d["efectivo"], d["transferencia"]) == (a["efectivo"] + 12000, a["transferencia"] + 8000)
    assert d["pedidos"] == a["pedidos"] + 1
    assert d["descuentos"] == a["descuentos"] + 3000
    assert resumen_hoy(api)["ventas_totales"] == antes["ventas_totales"] + 20000  # delivery entra en las ventas totales


def test_el_resumen_cuenta_los_cargos(api, dni):
    antes = resumen_hoy(api)["delivery"]
    p = crear(api, dni, ajuste_tipo="cargo", ajuste_monto=1500, ajuste_motivo="Envío")
    cobrar(api, p, 24500)
    d = resumen_hoy(api)["delivery"]
    assert (d["cargos"], d["total"]) == (antes["cargos"] + 1500, antes["total"] + 24500)


def test_corregir_el_cobro_mueve_el_reparto_en_el_resumen(api, dni):
    p = crear(api, dni)
    cobrar(api, p, 23000, 0)
    antes = resumen_hoy(api)["delivery"]
    api.patch(f"/delivery/pedidos/{p['id']}/cobro", json={"pago_efectivo": 3000, "pago_transferencia": 20000})
    d = resumen_hoy(api)["delivery"]
    assert (d["efectivo"], d["transferencia"]) == (antes["efectivo"] - 20000, antes["transferencia"] + 20000)
    assert d["total"] == antes["total"]


def test_un_pedido_eliminado_deja_de_contar_en_el_resumen(api, dni):
    p = crear(api, dni)
    cobrar(api, p, 23000)
    antes = resumen_hoy(api)["delivery"]
    api.delete(f"/delivery/pedidos/{p['id']}", json={"motivo": "Error"})
    d = resumen_hoy(api)["delivery"]
    assert (d["total"], d["pedidos"]) == (antes["total"] - 23000, antes["pedidos"] - 1)

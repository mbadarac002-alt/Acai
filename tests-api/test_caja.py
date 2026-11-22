"""Caja: puntos de venta, categorías, cierres diarios, gastos generales y resumen."""
import pytest

from conftest import dias_atras, errores, hoy, pedido_valido

pytestmark = pytest.mark.usefixtures("config")  # bowl $4.000 efectivo / $4.500 transferencia desde 2025-01-01


def cierre(**cambios):
    base = {"punto_venta_id": 1, "fecha": "2025-11-10", "tipo": "trabajado", "fondo_inicial": 5000,
            "bowls_efectivo": 5, "bowls_transferencia": 2, "gastos": 3000, "nota_gastos": "hielo y nafta", "efectivo_contado": 22000}
    return {**base, **cambios}


def gasto(**cambios):
    return {**{"fecha": "2025-11-10", "monto": 50000, "categoria_id": 1, "nota": "10 baldes"}, **cambios}


# ---------- Datos fijos ----------

def test_puntos_de_venta(api):
    pv = api.get("/puntos-venta").json()
    assert [p["nombre"] for p in pv] == ["Miramar 1", "Miramar 2", "Chapadmalal"]
    assert all(p["activo"] for p in pv)


def test_categorias_de_gasto(api):
    cats = api.get("/caja/categorias").json()
    assert len(cats) == 7
    assert sum(c["tipo"] == "stock" for c in cats) >= 1
    assert all({"id", "nombre", "tipo"} <= set(c) for c in cats)


def test_historial_de_precios_del_bowl(api):
    precios = api.get("/caja/precios").json()
    assert precios[0]["precio_efectivo"] == 4000 and precios[0]["precio_transferencia"] == 4500


# ---------- Cierres ----------

def test_cierre_trabajado_calcula_todo(api):
    r = api.post("/caja/cierres", json=cierre(fecha="2025-01-05"))
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["punto_venta"] == "Miramar 1"
    assert (c["ingresos_efectivo"], c["ingresos_transferencia"]) == (20000, 9000)
    assert c["efectivo_esperado"] == 22000  # fondo 5000 + efectivo 20000 - gastos 3000
    assert c["diferencia"] == 0
    assert (c["ventas"], c["utilidad_relativa"]) == (29000, 26000)
    assert (c["precio_bowl_efectivo"], c["precio_bowl_transferencia"]) == (4000, 4500)  # congela el precio del día


def test_diferencia_de_caja_exige_nota(api):
    r = api.post("/caja/cierres", json=cierre(fecha="2025-01-06", efectivo_contado=21000))
    assert r.status_code == 400
    assert "diferencia" in errores(r).lower() or "nota" in errores(r).lower()
    ok = api.post("/caja/cierres", json=cierre(fecha="2025-01-06", efectivo_contado=21000, nota_diferencia="Faltó un vuelto"))
    assert ok.status_code == 201
    assert ok.json()["diferencia"] == -1000  # faltante
    sob = api.post("/caja/cierres", json=cierre(fecha="2025-01-07", efectivo_contado=23500, nota_diferencia="Propina"))
    assert sob.json()["diferencia"] == 1500  # sobrante


def test_no_se_puede_cargar_dos_veces_el_mismo_punto_y_fecha(api):
    assert api.post("/caja/cierres", json=cierre(fecha="2025-01-08")).status_code == 201
    r = api.post("/caja/cierres", json=cierre(fecha="2025-01-08"))
    assert r.status_code == 409
    assert api.post("/caja/cierres", json=cierre(fecha="2025-01-08", punto_venta_id=2)).status_code == 201  # otro punto: sí


def test_dia_no_trabajado_exige_motivo(api):
    assert api.post("/caja/cierres", json={"punto_venta_id": 2, "fecha": "2025-01-09", "tipo": "no_trabajado"}).status_code == 400
    r = api.post("/caja/cierres", json={"punto_venta_id": 2, "fecha": "2025-01-09", "tipo": "no_trabajado", "motivo": "Lluvia", "bowls_efectivo": 99})
    assert r.status_code == 201
    c = r.json()
    assert (c["motivo"], c["ventas"], c["bowls_efectivo"]) == ("Lluvia", 0, 0)  # ignora los montos que vengan


def test_fin_de_temporada_motivo_opcional(api):
    r = api.post("/caja/cierres", json={"punto_venta_id": 3, "fecha": "2025-01-10", "tipo": "fin_temporada"})
    assert r.status_code == 201
    assert r.json()["motivo"]


@pytest.mark.parametrize("cambio, codigo", [
    ({"punto_venta_id": ""}, 400),
    ({"punto_venta_id": "uno"}, 400),
    ({"punto_venta_id": 99}, 404),
    ({"fecha": "10/11/2025"}, 400),
    ({"fecha": "2025-02-30"}, 400),
    ({"fecha": "2999-01-01"}, 400),  # futura
    ({"tipo": "feriado"}, 400),
    ({"fondo_inicial": -1}, 400),
    ({"fondo_inicial": ""}, 400),
    ({"bowls_efectivo": 2.5}, 400),
    ({"bowls_transferencia": -3}, 400),
    ({"gastos": "mucho"}, 400),
    ({"efectivo_contado": None}, 400),
    ({"fecha": "2024-12-31"}, 409),  # sin precio del bowl vigente en esa fecha
])
def test_cierre_invalido(api, cambio, codigo):
    r = api.post("/caja/cierres", json=cierre(fecha="2025-02-01", **cambio) if "fecha" not in cambio else cierre(**cambio))
    assert r.status_code == codigo, r.text
    errores(r)


def test_listar_cierres_con_filtros(api):
    api.post("/caja/cierres", json=cierre(fecha="2025-03-01", punto_venta_id=3))
    api.post("/caja/cierres", json=cierre(fecha="2025-03-02", punto_venta_id=3))
    api.post("/caja/cierres", json=cierre(fecha="2025-03-02", punto_venta_id=1))
    lista = api.get("/caja/cierres", params={"desde": "2025-03-01", "hasta": "2025-03-02"}).json()
    assert len(lista) == 3
    fechas = [c["fecha"] for c in lista]
    assert fechas == sorted(fechas, reverse=True)  # fecha descendente
    assert len(api.get("/caja/cierres", params={"desde": "2025-03-01", "hasta": "2025-03-02", "punto_venta_id": 3}).json()) == 2
    assert api.get("/caja/cierres", params={"desde": "2025-03-02", "hasta": "2025-03-02"}).json()[0]["fecha"] == "2025-03-02"


@pytest.mark.parametrize("params", [{"desde": "ayer"}, {"hasta": "2025-13-01"}, {"desde": "2025-03-02", "hasta": "2025-03-01"},
                                    {"punto_venta_id": "x"}, {"eliminados": "tal_vez"}])
def test_listar_cierres_invalido_da_400(api, params):
    assert api.get("/caja/cierres", params=params).status_code == 400


def test_corregir_cierre_recalcula(api):
    c = api.post("/caja/cierres", json=cierre(fecha="2025-04-01")).json()
    r = api.put(f"/caja/cierres/{c['id']}", json=cierre(fecha="2025-04-01", bowls_efectivo=6, efectivo_contado=26000))
    assert r.status_code == 200, r.text
    n = r.json()
    assert (n["ingresos_efectivo"], n["efectivo_esperado"], n["diferencia"]) == (24000, 26000, 0)
    assert n["corregido_en"]


def test_corregir_conserva_el_precio_del_cierre_aunque_cambie_el_precio_vigente(api):
    from conftest import CONFIG_BASE
    c = api.post("/caja/cierres", json=cierre(fecha="2025-04-02")).json()
    api.put("/config", json={**CONFIG_BASE, "precio_bowl_efectivo": 9000, "precio_bowl_transferencia": 9500, "precio_bowl_desde": "2025-04-02"})
    try:
        n = api.put(f"/caja/cierres/{c['id']}", json=cierre(fecha="2025-04-02", bowls_efectivo=1, bowls_transferencia=0, gastos=0, efectivo_contado=9000))
        assert n.status_code == 200, n.text
        assert n.json()["precio_bowl_efectivo"] == 4000  # sigue con el precio que ya tenía
        assert n.json()["efectivo_esperado"] == 9000
    finally:
        api.put("/config", json={**CONFIG_BASE, "precio_bowl_desde": "2025-04-02"})
    assert api.get("/config").json()["precio_bowl_efectivo"] == 4000


def test_se_puede_cambiar_el_tipo_de_un_cierre(api):
    c = api.post("/caja/cierres", json=cierre(fecha="2025-04-03")).json()
    n = api.put(f"/caja/cierres/{c['id']}", json={"punto_venta_id": 1, "fecha": "2025-04-03", "tipo": "no_trabajado", "motivo": "Se cargó mal"})
    assert n.status_code == 200 and n.json()["ventas"] == 0 and n.json()["tipo"] == "no_trabajado"


def test_corregir_no_puede_chocar_con_otro_cierre(api):
    api.post("/caja/cierres", json=cierre(fecha="2025-04-04"))
    otro = api.post("/caja/cierres", json=cierre(fecha="2025-04-05")).json()
    assert api.put(f"/caja/cierres/{otro['id']}", json=cierre(fecha="2025-04-04")).status_code == 409


def test_corregir_cierre_inexistente_da_404(api):
    assert api.put("/caja/cierres/9999999", json=cierre()).status_code == 404
    assert api.put("/caja/cierres/abc", json=cierre()).status_code == 404


def test_eliminar_cierre_exige_motivo_y_libera_la_fecha(api):
    c = api.post("/caja/cierres", json=cierre(fecha="2025-04-06")).json()
    assert api.delete(f"/caja/cierres/{c['id']}").status_code == 400
    assert api.delete(f"/caja/cierres/{c['id']}", json={"motivo": "  "}).status_code == 400
    r = api.delete(f"/caja/cierres/{c['id']}", json={"motivo": "Cargado por error"})
    assert r.status_code == 200
    assert r.json()["eliminado_en"] and r.json()["motivo_eliminacion"] == "Cargado por error"
    assert api.delete(f"/caja/cierres/{c['id']}", json={"motivo": "otra vez"}).status_code == 404
    assert not [x for x in api.get("/caja/cierres", params={"desde": "2025-04-06", "hasta": "2025-04-06"}).json()]
    assert len(api.get("/caja/cierres", params={"desde": "2025-04-06", "hasta": "2025-04-06", "eliminados": "solo"}).json()) == 1
    assert api.post("/caja/cierres", json=cierre(fecha="2025-04-06")).status_code == 201  # la fecha quedó libre


# ---------- Gastos generales ----------

def test_gasto_crud(api):
    g = api.post("/caja/gastos", json=gasto())
    assert g.status_code == 201, g.text
    g = g.json()
    assert (g["monto"], g["categoria_id"], g["nota"]) == (50000, 1, "10 baldes")
    assert g["categoria"] and g["tipo"]
    n = api.put(f"/caja/gastos/{g['id']}", json=gasto(monto=48000.5, nota="corregido"))
    assert n.status_code == 200 and n.json()["monto"] == 48000.5 and n.json()["corregido_en"]
    d = api.delete(f"/caja/gastos/{g['id']}", json={"motivo": "duplicado"})
    assert d.status_code == 200 and d.json()["motivo_eliminacion"] == "duplicado"
    assert api.put(f"/caja/gastos/{g['id']}", json=gasto()).status_code == 404  # ya eliminado


@pytest.mark.parametrize("cambio", [
    {"monto": 0}, {"monto": -10}, {"monto": "mucho"}, {"monto": ""}, {"monto": 2e9},
    {"categoria_id": 999}, {"categoria_id": "x"}, {"categoria_id": ""},
    {"fecha": "2999-01-01"}, {"fecha": "hoy"}, {"fecha": "2025-02-31"},
])
def test_gasto_invalido_da_400(api, cambio):
    r = api.post("/caja/gastos", json=gasto(**cambio))
    assert r.status_code == 400
    errores(r)


def test_eliminar_gasto_exige_motivo(api):
    g = api.post("/caja/gastos", json=gasto()).json()
    assert api.delete(f"/caja/gastos/{g['id']}").status_code == 400
    assert api.delete("/caja/gastos/9999999", json={"motivo": "x"}).status_code == 404


def test_listar_gastos_con_filtros(api):
    api.post("/caja/gastos", json=gasto(fecha="2025-05-01", categoria_id=1, monto=100))
    api.post("/caja/gastos", json=gasto(fecha="2025-05-02", categoria_id=2, monto=200))
    rango = {"desde": "2025-05-01", "hasta": "2025-05-02"}
    todos = api.get("/caja/gastos", params=rango).json()
    assert [g["fecha"] for g in todos] == ["2025-05-02", "2025-05-01"]
    assert [g["monto"] for g in api.get("/caja/gastos", params={**rango, "categoria_id": 2}).json()] == [200]


@pytest.mark.parametrize("params", [{"desde": "x"}, {"hasta": "2025-99-99"}, {"categoria_id": "x"}, {"eliminados": "?"},
                                    {"desde": "2025-05-02", "hasta": "2025-05-01"}])
def test_listar_gastos_invalido_da_400(api, params):
    assert api.get("/caja/gastos", params=params).status_code == 400


# ---------- Resumen ----------

def test_resumen_suma_minorista_gastos_y_resultado(api):
    api.post("/caja/cierres", json=cierre(fecha="2025-06-02", punto_venta_id=1))  # ventas 29000, gastos 3000
    api.post("/caja/cierres", json=cierre(fecha="2025-06-02", punto_venta_id=2, bowls_efectivo=1, bowls_transferencia=0, gastos=0, fondo_inicial=0, efectivo_contado=4000))
    api.post("/caja/gastos", json=gasto(fecha="2025-06-03", monto=10000, categoria_id=1))
    r = api.get("/caja/resumen", params={"desde": "2025-06-01", "hasta": "2025-06-30"})
    assert r.status_code == 200, r.text
    cuerpo = r.json()
    p = cuerpo["periodos"][0]
    assert p["minorista"]["ventas_total"] == 33000
    assert p["minorista"]["gastos"] == 3000
    assert p["utilidad_relativa"] == 30000
    assert p["gastos_generales"]["total"] == 10000
    assert p["resultado"] == 20000
    assert p["ventas_totales"] == 33000
    assert {x["nombre"] for x in p["minorista"]["puntos"]} == {"Miramar 1", "Miramar 2", "Chapadmalal"}
    assert p["delivery"]["total"] == 0 and p["mayorista"]["total"] == 0


def test_resumen_agrupado_por_dia_incluye_los_dias_vacios(api):
    r = api.get("/caja/resumen", params={"desde": "2025-07-01", "hasta": "2025-07-07", "agrupar": "dia"}).json()
    assert len(r["periodos"]) == 7
    r = api.get("/caja/resumen", params={"desde": "2025-07-01", "hasta": "2025-09-30", "agrupar": "mes"}).json()
    assert len(r["periodos"]) == 3
    r = api.get("/caja/resumen", params={"desde": "2025-07-01", "hasta": "2025-07-31", "agrupar": "semana"}).json()
    assert len(r["periodos"]) >= 4


def test_resumen_avisa_dias_sin_cierre_y_dias_no_trabajados(api):
    api.post("/caja/cierres", json=cierre(fecha="2025-08-01", punto_venta_id=1))
    api.post("/caja/cierres", json={"punto_venta_id": 1, "fecha": "2025-08-02", "tipo": "no_trabajado", "motivo": "Lluvia fuerte"})
    r = api.get("/caja/resumen", params={"desde": "2025-08-01", "hasta": "2025-08-05"}).json()
    assert any(n["motivo"] == "Lluvia fuerte" and n["fecha"] == "2025-08-02" for n in r["no_trabajados"])
    pv2 = [a for a in r["avisos"] if a["punto_venta_id"] == 2]
    assert pv2 and pv2[0]["dias_sin_cierre"] >= 1  # el punto 2 no cargó ningún cierre en ese rango
    assert all(a["dias_sin_cierre"] == len(a["fechas"]) for a in r["avisos"])


def test_un_cierre_o_gasto_eliminado_no_cuenta_en_el_resumen(api):
    c = api.post("/caja/cierres", json=cierre(fecha="2025-10-01")).json()
    g = api.post("/caja/gastos", json=gasto(fecha="2025-10-01", monto=7000)).json()
    antes = api.get("/caja/resumen", params={"desde": "2025-10-01", "hasta": "2025-10-01"}).json()["periodos"][0]
    assert antes["minorista"]["ventas_total"] == 29000 and antes["gastos_generales"]["total"] == 7000
    api.delete(f"/caja/cierres/{c['id']}", json={"motivo": "x"})
    api.delete(f"/caja/gastos/{g['id']}", json={"motivo": "x"})
    despues = api.get("/caja/resumen", params={"desde": "2025-10-01", "hasta": "2025-10-01"}).json()["periodos"][0]
    assert despues["minorista"]["ventas_total"] == 0 and despues["gastos_generales"]["total"] == 0


def test_el_resumen_suma_los_pedidos_mayoristas_cobrados_hoy(api, anon, dni):
    desde = hoy()
    base = api.get("/caja/resumen", params={"desde": desde, "hasta": desde}).json()["periodos"][0]["mayorista"]
    p = anon.post("/api/pedidos", json=pedido_valido(dni, cantidad=2)).json()  # 20000
    # Sin cobrar no suma.
    assert api.get("/caja/resumen", params={"desde": desde, "hasta": desde}).json()["periodos"][0]["mayorista"]["total"] == base["total"]
    api.patch(f"/pedidos/{p['pedido_id']}", json={"estado": "cobrado", "pago_efectivo": 15000, "pago_transferencia": 5000})
    m = api.get("/caja/resumen", params={"desde": desde, "hasta": desde}).json()["periodos"][0]["mayorista"]
    assert m["total"] == base["total"] + 20000
    assert m["efectivo"] == base["efectivo"] + 15000 and m["transferencia"] == base["transferencia"] + 5000
    assert m["pedidos"] == base["pedidos"] + 1
    # Si se elimina, deja de contar.
    api.delete(f"/pedidos/{p['pedido_id']}")
    assert api.get("/caja/resumen", params={"desde": desde, "hasta": desde}).json()["periodos"][0]["mayorista"]["total"] == base["total"]


@pytest.mark.parametrize("params", [
    {}, {"desde": "2025-01-01"}, {"hasta": "2025-01-01"},
    {"desde": "x", "hasta": "y"},
    {"desde": "2025-02-02", "hasta": "2025-02-01"},
    {"desde": "2024-01-01", "hasta": "2025-12-31"},  # más de 366 días
    {"desde": "2025-01-01", "hasta": "2025-01-31", "agrupar": "siglo"},
])
def test_resumen_invalido_da_400(api, params):
    r = api.get("/caja/resumen", params=params)
    assert r.status_code == 400
    errores(r)

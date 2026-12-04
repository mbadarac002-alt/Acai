"""Caja negra: devolución de mercadería de Chapadmalal (spec-devolucion)."""
import pytest

CFG = {"precio_balde": 1000, "umbral_baldes": 10, "descuento_pct": 15, "hora_corte": "12:00", "email_propietario": "dueno@example.com",
       "precio_bowl_efectivo": 10000, "precio_bowl_transferencia": 10000, "precio_bowl_desde": "2020-01-01"}


@pytest.fixture(scope="module", autouse=True)
def precios(api):
    r = api.put("/config", json=CFG)
    assert r.status_code == 200, r.text


def cierre(**cambios):
    return {"punto_venta_id": 3, "fecha": "2025-01-10", "tipo": "trabajado", "fondo_inicial": 0, "bowls_efectivo": 8, "bowls_transferencia": 2,
            "gastos": 10000, "efectivo_contado": 90000, "devolucion": 20000, "devolucion_medio": "efectivo",
            "devolucion_motivo": "50 % de mercadería", **cambios}


def test_ejemplo_del_spec_en_cierre_y_resumen(api):
    r = api.post("/caja/cierres", json=cierre())
    assert r.status_code == 201, r.text
    c = r.json()
    assert (c["efectivo_esperado"], c["diferencia"], c["ventas"]) == (90000, 0, 100000)
    assert (c["utilidad_antes_devoluciones"], c["devolucion"], c["utilidad_relativa"]) == (90000, 20000, 110000)
    p = api.get("/caja/resumen?desde=2025-01-10&hasta=2025-01-10").json()["periodos"][0]
    assert (p["ventas_totales"], p["devoluciones"], p["utilidad_relativa"]) == (100000, 20000, 110000)


@pytest.mark.parametrize("cambios", [{"devolucion_medio": ""}, {"devolucion_motivo": ""}, {"punto_venta_id": 1}, {"devolucion": -5}])
def test_rechazos(api, cambios):
    r = api.post("/caja/cierres", json=cierre(fecha="2025-01-11", **cambios))
    assert r.status_code == 400, r.text

"""Delivery sin precios de los potes configurados: no se puede cargar un pedido hasta que se configuren."""
import pytest

from conftest import CONFIG_BASE, errores


@pytest.fixture(scope="module", autouse=True)
def sin_potes(api):
    r = api.put("/config", json=CONFIG_BASE)  # sin precios de potes
    assert r.status_code == 200
    assert r.json()["precio_pote_medio"] is None and r.json()["precio_pote_kilo"] is None


def pedido(dni_, /, **cambios):
    return {"dni": dni_, "nombre": "Ana Pérez", "direccion": "Calle 1 123", "telefono": "11 5555-1234",
            "potes_medio": 1, "potes_kilo": 0, "fecha_entrega": "2030-01-10", **cambios}


def test_sin_precio_del_pote_no_se_puede_cargar(api, dni):
    r = api.post("/delivery/pedidos", json=pedido(dni))
    assert r.status_code == 409
    assert "½ kilo" in errores(r)
    assert api.get("/delivery/pedidos", params={"dni": dni}).json() == []  # no se guardó ni el cliente
    assert api.get(f"/delivery/clientes/{dni}").status_code == 404


def test_pide_el_precio_solo_del_tipo_de_pote_que_se_pide(api, dni):
    api.put("/config", json={**CONFIG_BASE, "precio_pote_kilo": 11000})
    r = api.post("/delivery/pedidos", json=pedido(dni, potes_medio=1, potes_kilo=1))
    assert r.status_code == 409 and "½ kilo" in errores(r) and "1 kilo" not in errores(r)
    assert api.post("/delivery/pedidos", json=pedido(dni, potes_medio=0, potes_kilo=1)).status_code == 201  # el kilo sí tiene precio
    api.put("/config", json={**CONFIG_BASE, "precio_pote_medio": 6000})
    assert api.post("/delivery/pedidos", json=pedido(dni, potes_medio=1, potes_kilo=1)).status_code == 201

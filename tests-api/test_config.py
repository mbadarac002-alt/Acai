"""Configuración: precios, descuento, hora de corte, notificaciones, precios del bowl."""
import pytest

from conftest import CONFIG_BASE, errores, hoy


def test_get_config_trae_los_campos(api):
    r = api.get("/config")
    assert r.status_code == 200
    c = r.json()
    for campo in ("precio_balde", "umbral_baldes", "descuento_pct", "hora_corte", "canal_notificacion",
                  "precio_bowl_efectivo", "precio_bowl_transferencia", "precio_pote_medio", "precio_pote_kilo"):
        assert campo in c, campo


def test_guardar_y_releer(api):
    r = api.put("/config", json={**CONFIG_BASE, "precio_balde": 12345.5, "umbral_baldes": 15, "descuento_pct": 8, "hora_corte": "10:30"})
    assert r.status_code == 200
    c = api.get("/config").json()
    assert (c["precio_balde"], c["umbral_baldes"], c["descuento_pct"], c["hora_corte"]) == (12345.5, 15, 8, "10:30")
    api.put("/config", json=CONFIG_BASE)


def test_el_precio_publico_sale_de_la_config(api, anon):
    api.put("/config", json={**CONFIG_BASE, "precio_balde": 11000})
    assert anon.get("/api/precio").json() == {"precio_balde": 11000}
    api.put("/config", json=CONFIG_BASE)


@pytest.mark.parametrize("cambio, mensaje", [
    ({"precio_balde": 0}, "precio del balde"),
    ({"precio_balde": -5}, "precio del balde"),
    ({"precio_balde": "abc"}, "precio del balde"),
    ({"umbral_baldes": -1}, "umbral"),
    ({"umbral_baldes": 2.5}, "umbral"),
    ({"descuento_pct": 101}, "descuento"),
    ({"descuento_pct": -1}, "descuento"),
    ({"hora_corte": "25:00"}, "hora de corte"),
    ({"hora_corte": "9:00"}, "hora de corte"),
    ({"email_propietario": "no-es-un-mail"}, "mail"),
    ({"canal_notificacion": "paloma"}, "Canal"),
    ({"canal_notificacion": "telegram"}, "Telegram"),
    ({"canal_notificacion": "ambos", "email_propietario": ""}, "mail"),
    ({"telegram_chat_id": "abc"}, "Telegram"),
    ({"precio_bowl_efectivo": 5000, "precio_bowl_transferencia": ""}, "dos precios del bowl"),
    ({"precio_bowl_efectivo": 0, "precio_bowl_transferencia": 100}, "bowl"),
    ({"precio_bowl_desde": "2025-13-45"}, "fecha"),
    ({"precio_pote_medio": 0}, "pote"),
])
def test_config_invalida_da_400_y_no_guarda(api, cambio, mensaje):
    antes = api.get("/config").json()
    r = api.put("/config", json={**CONFIG_BASE, **cambio})
    assert r.status_code == 400
    assert mensaje.lower() in errores(r).lower()
    assert api.get("/config").json() == antes  # si hay un error no se guarda nada


def test_lo_que_no_se_manda_de_las_notificaciones_se_conserva(api):
    api.put("/config", json={**CONFIG_BASE, "email_propietario": "dueno@example.com", "canal_notificacion": "mail"})
    api.put("/config", json=CONFIG_BASE)  # sin email ni canal
    c = api.get("/config").json()
    assert c["email_propietario"] == "dueno@example.com"
    assert c["canal_notificacion"] == "mail"


def test_precios_de_los_potes_son_opcionales_e_independientes(api):
    r = api.put("/config", json={**CONFIG_BASE, "precio_pote_medio": 6000})
    assert r.status_code == 200
    assert r.json()["precio_pote_medio"] == 6000
    r = api.put("/config", json={**CONFIG_BASE, "precio_pote_kilo": 11000})  # no pisa el del medio
    assert (r.json()["precio_pote_medio"], r.json()["precio_pote_kilo"]) == (6000, 11000)
    r = api.put("/config", json=CONFIG_BASE)  # sin potes: no se modifican
    assert (r.json()["precio_pote_medio"], r.json()["precio_pote_kilo"]) == (6000, 11000)


def test_precios_del_bowl_guardan_historial(api):
    api.put("/config", json=CONFIG_BASE)
    r = api.put("/config", json={**CONFIG_BASE, "precio_bowl_efectivo": 5000, "precio_bowl_transferencia": 5500, "precio_bowl_desde": "2025-06-01"})
    assert r.status_code == 200
    historial = api.get("/caja/precios").json()
    desde = {h["vigente_desde"]: h for h in historial}
    assert desde["2025-01-01"]["precio_efectivo"] == 4000  # el anterior no se pisa
    assert desde["2025-06-01"]["precio_efectivo"] == 5000
    assert [h["vigente_desde"] for h in historial] == sorted(desde, reverse=True)
    assert r.json()["precio_bowl_efectivo"] == 5000  # el vigente hoy es el más nuevo
    # Guardar de nuevo los mismos precios no ensucia el historial.
    api.put("/config", json={**CONFIG_BASE, "precio_bowl_efectivo": 5000, "precio_bowl_transferencia": 5500, "precio_bowl_desde": "2025-06-01"})
    assert len(api.get("/caja/precios").json()) == len(historial)
    api.put("/config", json={**CONFIG_BASE, "precio_bowl_efectivo": 4000, "precio_bowl_transferencia": 4500, "precio_bowl_desde": "2025-06-01"})

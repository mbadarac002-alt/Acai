"""Control de salud y página principal como caja negra (spec-docker, INV-10)."""


def test_health_responde_ok_sin_contrasena(anon):
    r = anon.get("/health")
    assert r.status_code == 200
    cuerpo = r.json()
    assert (cuerpo["status"], cuerpo["service"]) == ("ok", "acai")
    assert set(cuerpo) == {"status", "service", "version"}


def test_la_pagina_principal_se_sirve_desde_el_mismo_origen(anon):
    r = anon.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]

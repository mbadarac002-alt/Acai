"""Acceso al panel y cobertura del Swagger: cada operación documentada existe y está protegida."""
import re

import pytest
import requests

from conftest import Cliente


def _operaciones(spec):
    for ruta, metodos in spec["paths"].items():
        for metodo, op in metodos.items():
            if metodo in ("get", "post", "put", "patch", "delete") and "Delivery" not in op.get("tags", []):
                yield metodo.upper(), ruta, op


def _spec(web):
    r = web.get("/api-docs/openapi.json")
    assert r.status_code == 200
    return r.json()


def test_portada_publica_y_panel_protegido(anon, web):
    assert anon.get("/").status_code == 200
    assert anon.get("/admin").status_code == 401
    assert web.get("/admin").status_code == 200


def test_api_docs_exige_login(anon, web):
    assert anon.get("/api-docs").status_code == 401
    assert anon.get("/api-docs/openapi.json").status_code == 401
    assert web.get("/api-docs").status_code == 200


def test_clave_incorrecta_rechazada(servidor):
    mal = Cliente(servidor + "/api/admin", admin=False)
    mal.s.auth = ("admin", "otra-clave")
    assert mal.get("/config").status_code == 401
    mal.s.auth = ("otro", "clave-de-prueba")
    assert mal.get("/config").status_code == 401


def test_el_401_pide_credenciales_basic(servidor):
    r = requests.get(servidor + "/api/admin/config", timeout=10)
    assert r.status_code == 401
    assert r.headers["WWW-Authenticate"].startswith("Basic")


def test_swagger_es_openapi_valido(web):
    spec = _spec(web)
    assert spec["openapi"].startswith("3.")
    assert len(spec["paths"]) > 10
    assert "basicAuth" in spec["components"]["securitySchemes"]


def test_cada_operacion_documentada_exige_login(web, anon):
    # Sin credenciales NINGUNA operación del panel responde: todas dan 401 (incluida la de delivery).
    spec = _spec(web)
    for metodo, ruta, _ in _operaciones(spec):
        url = "/api/admin" + re.sub(r"\{\w+\}", "1", ruta)
        r = anon.request(metodo, url)
        assert r.status_code == 401, f"{metodo} {ruta} respondió {r.status_code} sin login"


def test_cada_operacion_documentada_existe_y_responde(api, web, config):
    """Llama a cada operación (menos delivery) con el ejemplo del Swagger. Tiene que responder con alguno de
    los códigos que la propia documentación declara: nada de 404 de ruta inexistente ni 500."""
    spec = _spec(web)
    revisadas = 0
    for metodo, ruta, op in _operaciones(spec):
        url = re.sub(r"\{\w+\}", "999999", ruta)
        kw = {}
        cuerpo = op.get("requestBody", {}).get("content", {}).get("application/json", {})
        if "example" in cuerpo:
            kw["json"] = cuerpo["example"]
        params = {p["name"]: p["example"] for p in op.get("parameters", []) if p["in"] == "query" and p.get("required")}
        r = api.request(metodo, url, params=params, **kw)
        declarados = {int(c) for c in op["responses"] if c.isdigit()}
        assert r.status_code in declarados, f"{metodo} {ruta}: respondió {r.status_code}, la documentación declara {sorted(declarados)}"
        revisadas += 1
    assert revisadas >= 14  # config 2 + puntos de venta 1 + caja 11


def test_las_rutas_inexistentes_dan_404(api):
    assert api.get("/no-existe").status_code == 404

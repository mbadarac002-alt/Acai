"""Protecciones de la aplicación publicada como caja negra (spec-protecciones)."""


def test_las_respuestas_llevan_cabeceras_de_seguridad(anon):
    r = anon.get("/api/precio")
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["X-Frame-Options"] == "DENY"


def test_tras_diez_claves_erradas_el_panel_se_bloquea(anon):
    for _ in range(10):
        assert anon.get("/api/admin/pedidos", auth=("admin", "mala")).status_code == 401
    r = anon.get("/api/admin/pedidos", auth=("admin", "mala"))
    assert r.status_code == 429
    assert int(r.headers["Retry-After"]) > 0
    assert r.json()["errores"]

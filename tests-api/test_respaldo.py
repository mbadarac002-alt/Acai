"""Copia de seguridad como caja negra (spec-respaldo)."""
import re
import sqlite3

from conftest import pedido_valido


def test_la_copia_exige_login(anon):
    for ruta in ("/api/admin/respaldo", "/api/admin/respaldo/estado"):
        r = anon.get(ruta)
        assert r.status_code == 401
        assert not r.content.startswith(b"SQLite format 3")


def test_la_copia_se_descarga_y_tiene_los_pedidos(api, anon, config, dni, tmp_path):
    pedido = anon.post("/api/pedidos", json=pedido_valido(dni)).json()
    r = api.get("/respaldo")
    assert r.status_code == 200
    assert re.search(r'filename="acai-copia-\d{4}-\d{2}-\d{2}-\d{4}\.db"', r.headers["content-disposition"])
    assert r.headers["cache-control"] == "no-store"
    archivo = tmp_path / "copia.db"
    archivo.write_bytes(r.content)
    base = sqlite3.connect(archivo)
    try:
        assert base.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert base.execute("SELECT cantidad FROM pedidos WHERE id = ?", (pedido["pedido_id"],)).fetchone() == (2,)
    finally:
        base.close()
    estado = api.get("/respaldo/estado").json()
    assert estado["ultima"] and estado["avisar"] is False

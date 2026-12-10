"""docker-compose.yml y .env.example como texto (spec-ia-compose, INV-11). No necesita Docker ni el servidor."""
import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent


def _leer(nombre):
    return (RAIZ / nombre).read_text(encoding="utf-8")


def test_compose_tiene_app_y_ollama_con_perfil_local():
    c = _leer("docker-compose.yml")
    assert re.search(r"^  app:$", c, re.M) and re.search(r"^  ollama:$", c, re.M)
    assert "profiles: [local]" in c
    assert "ollama/ollama" in c


def test_compose_no_publica_ollama_ni_contiene_secretos():
    c = _leer("docker-compose.yml")
    ollama = c.split("  ollama:")[1].split("\nvolumes:")[0]
    assert "ports:" not in ollama
    assert not re.search(r"sk-ant-|\d{8,10}:[A-Za-z0-9_-]{35}", c)


def test_env_example_existe_sin_secretos_y_env_esta_ignorado():
    e = _leer(".env.example")
    assert "IA_PROVEEDOR=anthropic" in e
    assert not re.search(r"sk-ant-|^ADMIN_PASSWORD=\S", e, re.M)
    assert re.search(r"^\.env$", _leer(".gitignore"), re.M)

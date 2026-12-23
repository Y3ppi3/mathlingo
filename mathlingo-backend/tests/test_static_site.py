"""Serving the built frontend from the API process (app/static_site.py)."""
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.static_site import mount_frontend


def _client(tmp_path):
    (tmp_path / "index.html").write_text("<!doctype html><title>app</title>")
    (tmp_path / "robots.txt").write_text("User-agent: *")
    (tmp_path.parent / "secret.txt").write_text("outside of dist")
    app = FastAPI()

    @app.get("/admin/users")
    def users():
        return []

    assert mount_frontend(app, tmp_path)
    return TestClient(app)


def test_admin_panel_page_is_served_on_direct_navigation(tmp_path):
    client = _client(tmp_path)
    response = client.get("/admin/login", headers={"Accept": "text/html,application/xhtml+xml"})
    assert response.status_code == 200
    assert "<title>app</title>" in response.text


def test_unknown_api_paths_still_return_json_404(tmp_path):
    client = _client(tmp_path)
    assert client.get("/admin/nope", headers={"Accept": "application/json"}).status_code == 404
    assert client.get("/api/nope", headers={"Accept": "text/html"}).status_code == 404
    assert client.get("/admin/users").json() == []


def test_static_files_cannot_escape_dist(tmp_path):
    client = _client(tmp_path)
    assert client.get("/robots.txt").text == "User-agent: *"
    for path in ("/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt"):
        assert "outside of dist" not in client.get(path).text


def test_missing_trailing_slash_redirects_to_the_api_route(tmp_path):
    (tmp_path / "index.html").write_text("<!doctype html>")
    app = FastAPI()

    from fastapi import APIRouter

    router = APIRouter()

    @router.get("/")
    def subjects():
        return ["ok"]

    app.include_router(router, prefix="/api/subjects")

    mount_frontend(app, tmp_path)
    client = TestClient(app)
    response = client.get("/api/subjects?limit=5")
    assert response.status_code == 200 and response.json() == ["ok"]
    assert client.get("/api/unknown").status_code == 404


def test_admin_page_sharing_a_url_with_an_api_route_serves_the_app(tmp_path):
    from app.static_site import make_admin_navigation_middleware

    (tmp_path / "index.html").write_text("<!doctype html><title>app</title>")
    app = FastAPI()
    app.middleware("http")(make_admin_navigation_middleware(tmp_path))

    @app.get("/admin/tutors")
    def tutors():
        return []

    mount_frontend(app, tmp_path)
    client = TestClient(app)
    assert "<title>app</title>" in client.get("/admin/tutors", headers={"Accept": "text/html"}).text
    assert client.get("/admin/tutors", headers={"Accept": "application/json, text/plain, */*"}).json() == []


def test_head_request_on_the_app_shell_succeeds(tmp_path):
    client = _client(tmp_path)
    assert client.head("/").status_code == 200
    assert client.head("/dashboard").status_code == 200

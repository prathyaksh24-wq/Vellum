import json
import socket
import sys

import pytest

from agent.tools import dev_server as module

SERVER = "import http.server,sys; s=http.server.HTTPServer(('127.0.0.1',0),http.server.SimpleHTTPRequestHandler); print('Local: http://127.0.0.1:%d/'%s.server_port,flush=True); s.serve_forever()"


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    opened = []
    monkeypatch.setattr(module, "_open_in_browser", lambda url: opened.append(url) or True)
    yield opened
    module.stop_all()


def start(tmp_path, script=SERVER, **arguments):
    (tmp_path / "server.py").write_text(script, encoding="utf-8")
    quote = "& " if sys.platform == "win32" else ""
    return json.loads(module.dev_server.invoke({"action": "start", "command": f"{quote}'{sys.executable}' server.py", "cwd": str(tmp_path), **arguments}))


def test_a_started_server_answers_opens_in_the_browser_and_stops(tmp_path, monkeypatch, isolated):
    monkeypatch.setattr("agent.terminal.approval.runs_without_asking", lambda command: True)
    result = start(tmp_path)
    assert result["status"] == "running", result
    assert isolated == [result["url"]]
    port = int(result["url"].rsplit(":", 1)[1].strip("/"))
    assert module._answers(port)
    again = start(tmp_path)
    assert again["reused"] is True and again["server_id"] == result["server_id"]
    assert "Local:" in json.loads(module.dev_server.invoke({"action": "logs"}))["log"]
    assert json.loads(module.dev_server.invoke({"action": "stop"}))["status"] == "stopped"
    module._SERVERS.clear()
    with pytest.raises(OSError):
        socket.create_connection(("127.0.0.1", port), timeout=1).close()


def test_nothing_starts_without_approval(tmp_path, monkeypatch, isolated):
    monkeypatch.setattr("agent.terminal.approval.runs_without_asking", lambda command: False)
    monkeypatch.setattr("agent.tools.terminal_command._user_can_answer", lambda: False)
    monkeypatch.setattr(module, "DevServer", lambda *_: pytest.fail("started without approval"))
    assert start(tmp_path)["status"] == "denied"
    monkeypatch.setattr("agent.tools.terminal_command._user_can_answer", lambda: True)
    monkeypatch.setattr("agent.tools.terminal_command._ask", lambda *_: "denied")
    assert start(tmp_path)["status"] == "denied"
    assert isolated == []


def test_a_server_that_exits_reports_its_output(tmp_path, monkeypatch, isolated):
    monkeypatch.setattr("agent.terminal.approval.runs_without_asking", lambda command: True)
    result = start(tmp_path, "print('missing dependency'); raise SystemExit(3)")
    assert result["status"] == "failed" and result["exit_code"] is not None
    assert "missing dependency" in result["log"]


@pytest.mark.parametrize("output,url", [
    ("  Local:   http://localhost:5173/", "http://localhost:5173/"),
    ("Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C)", "http://localhost:8000"),
    ("Serving HTTP on :: port 8000 (http://[::]:8000/) ...", "http://localhost:8000/"),
    ("see https://example.org", ""),
])
def test_address_is_read_from_server_output(output, url):
    assert module.find_url(output) == url

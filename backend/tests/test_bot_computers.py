import json

import pytest

from agent.bot_computers import manager as manager_module
from agent.bot_computers.binding import bind, bot_for_thread, clear
from agent.bot_computers.manager import IDLE_SECONDS, BotComputerError, BotComputers, Result


class FakeDocker:
    """Records docker calls and answers like a running Docker Desktop."""

    def __init__(self, *, daemon=True, image=True):
        self.daemon = daemon
        self.image = image
        self.containers: dict[str, dict] = {}
        self.volumes: set[str] = set()
        self.calls: list[list[str]] = []

    def __call__(self, argv, timeout, stdin=None):
        args = argv[1:]
        self.calls.append(args)
        if args[0] == "version":
            return Result(0, "27.0.0\n", "") if self.daemon else Result(1, "", "daemon not running")
        if args[:2] == ["image", "inspect"]:
            return Result(0 if self.image else 1, "[]", "")
        if args[0] == "build":
            self.image = True
            return Result(0, "", "")
        if args[0] == "inspect":
            info = self.containers.get(args[1])
            return Result(0, json.dumps([info]), "") if info else Result(1, "", "No such object")
        if args[0] == "run":
            name = args[args.index("--name") + 1]
            for i, value in enumerate(args):
                if value == "-v":
                    self.volumes.add(args[i + 1].split(":")[0])
            self.containers[name] = {"State": {"Running": True},
                                     "NetworkSettings": {"Ports": {"6080/tcp": [{"HostIp": "127.0.0.1", "HostPort": "49200"}]}}}
            return Result(0, "id\n", "")
        if args[0] == "start":
            self.containers[args[1]]["State"]["Running"] = True
            return Result(0, "", "")
        if args[0] == "stop":
            self.containers[args[-1]]["State"]["Running"] = False
            return Result(0, "", "")
        if args[:2] == ["rm", "-f"]:
            self.containers.pop(args[2], None)
            return Result(0, "", "")
        if args[:2] == ["volume", "rm"]:
            self.volumes.discard(args[-1])
            return Result(0, "", "")
        if args[0] == "ps":
            return Result(0, "".join(name + "\n" for name, info in self.containers.items() if info["State"]["Running"]), "")
        if args[0] == "exec":
            return Result(0, json.dumps({"ok": True, "url": "https://example.com", "title": "Example"}) + "\n", "")
        return Result(0, "", "")


@pytest.fixture
def docker(tmp_path):
    fake = FakeDocker()
    computers = BotComputers(tmp_path / "bot_computers.json", runner=fake, docker="docker", clock=lambda: 1000.0)
    computers._ensure_reaper = lambda: None
    return fake, computers


def test_each_bot_gets_its_own_container_and_volumes(docker):
    fake, computers = docker
    calendar = computers.start("calendar")
    books = computers.start("books")
    assert calendar["state"] == books["state"] == "on"
    assert set(fake.containers) == {"vellum-bot-calendar", "vellum-bot-books"}
    assert fake.volumes == {"vellum-bot-calendar-workspace", "vellum-bot-calendar-home",
                            "vellum-bot-books-workspace", "vellum-bot-books-home"}


def test_screen_is_published_on_localhost_only_with_a_password(docker):
    fake, computers = docker
    status = computers.start("calendar")
    run = next(call for call in fake.calls if call[0] == "run")
    assert run[run.index("-p") + 1] == "127.0.0.1::6080"
    assert status["screen"]["url"] == "http://127.0.0.1:49200/vnc.html"
    assert 0 < len(status["screen"]["password"]) <= 8
    assert computers.status("calendar")["screen"]["password"] == status["screen"]["password"]


def test_stop_keeps_files_and_wipe_deletes_them(docker):
    fake, computers = docker
    computers.start("calendar")
    assert computers.stop("calendar")["state"] == "stopped"
    assert "vellum-bot-calendar-workspace" in fake.volumes
    assert computers.start("calendar")["state"] == "on"
    assert computers.wipe("calendar")["state"] == "off"
    assert not {"vellum-bot-calendar-workspace", "vellum-bot-calendar-home"} & fake.volumes


def test_docker_not_running_is_reported_and_blocks_start(tmp_path):
    computers = BotComputers(tmp_path / "s.json", runner=FakeDocker(daemon=False), docker="docker")
    assert computers.status("calendar")["engine"] == "stopped"
    with pytest.raises(BotComputerError) as error:
        computers.start("calendar")
    assert error.value.code == "ENGINE_NOT_READY"


def test_missing_image_builds_in_the_background(tmp_path, monkeypatch):
    fake = FakeDocker(image=False)
    started = []
    monkeypatch.setattr(manager_module.threading, "Thread",
                        lambda target, name, daemon: type("T", (), {"start": lambda self: started.append(target)})())
    computers = BotComputers(tmp_path / "s.json", runner=fake, docker="docker")
    assert computers.start("calendar")["state"] == "building"
    assert len(started) == 1
    started[0]()
    assert fake.image and computers.start("calendar")["state"] == "on"


def test_bot_ids_are_validated(docker):
    _, computers = docker
    for bad in ("", "../x", "Calendar Agent", "a" * 41):
        with pytest.raises(BotComputerError):
            computers.status(bad)


def test_idle_computers_stop(tmp_path):
    now = [1000.0]
    fake = FakeDocker()
    computers = BotComputers(tmp_path / "s.json", runner=fake, docker="docker", clock=lambda: now[0])
    computers._ensure_reaper = lambda: None
    computers.start("calendar")
    now[0] += IDLE_SECONDS - 1
    assert computers.reap_idle() == []
    now[0] += 2
    assert computers.reap_idle() == ["calendar"]
    assert fake.containers["vellum-bot-calendar"]["State"]["Running"] is False


def test_tool_acts_only_on_the_bound_bots_computer(docker, monkeypatch):
    from agent.tools import bot_computer as tool

    fake, computers = docker
    monkeypatch.setattr(tool, "bot_computers", lambda: computers)
    clear()
    config = {"configurable": {"thread_id": "t1"}}
    assert json.loads(tool.run_bot_computer("open", url="example.com", config=config))["error"]["code"] == "NOT_A_BOT_CHAT"
    bind("t1", "calendar")
    assert bot_for_thread("t1") == "calendar"
    result = json.loads(tool.run_bot_computer("open", url="example.com", config=config))
    assert result["ok"] is True
    execs = [call for call in fake.calls if call[0] == "exec"]
    assert execs[-1][execs[-1].index("-u") + 4] == "vellum-bot-calendar"
    assert execs[-1][-2:] == ["open", "example.com"]


def test_first_action_in_a_chat_asks_once(docker, monkeypatch):
    from agent.tools import bot_computer as tool

    _, computers = docker
    monkeypatch.setattr(tool, "bot_computers", lambda: computers)
    tool._approved_threads.clear()
    asked = []

    class Harness:
        def request_approval(self, title, details):
            asked.append(details["action"])
            return "approved"

    import agent.harness
    import agent.computer_use_runtime as runtime
    monkeypatch.setattr(agent.harness, "get_harness", lambda: Harness())
    monkeypatch.setattr(type(runtime.computer_use_runtime), "full_access", property(lambda self: False))
    bind("t2", "books")
    config = {"configurable": {"thread_id": "t2"}}
    tool.run_bot_computer("page_text", config=config)
    tool.run_bot_computer("click", target="Next", config=config)
    tool.run_bot_computer("shell", command="ls", config=config)
    assert asked == ["click"]


def test_denied_action_runs_nothing(docker, monkeypatch):
    from agent.tools import bot_computer as tool

    fake, computers = docker
    monkeypatch.setattr(tool, "bot_computers", lambda: computers)
    tool._approved_threads.clear()

    import agent.harness
    import agent.computer_use_runtime as runtime
    monkeypatch.setattr(agent.harness, "get_harness", lambda: type("H", (), {"request_approval": lambda self, t, d: "denied"})())
    monkeypatch.setattr(type(runtime.computer_use_runtime), "full_access", property(lambda self: False))
    bind("t3", "books")
    result = json.loads(tool.run_bot_computer("shell", command="rm -rf /workspace/x", config={"configurable": {"thread_id": "t3"}}))
    assert result["error"]["code"] == "APPROVAL_DENIED"
    assert not [call for call in fake.calls if call[0] == "exec"]


class FakeWsl:
    """Answers like wsl.exe: no Vellum distro until --import, then Podman after setup."""

    def __init__(self):
        self.calls = []
        self.imported = False
        self.ready = False

    def __call__(self, argv, timeout, stdin=None):
        self.calls.append(argv)
        args = argv[1:]
        if args == ["-l", "-q"]:
            names = "docker-desktop\n" + ("vellum-computers\n" if self.imported else "")
            return Result(0, "\x00".join(names), "")
        if args[:1] == ["--import"]:
            self.imported = True
            return Result(0, "", "")
        if "touch" in args:
            self.ready = True
        if "test" in args:
            return Result(0 if self.ready else 1, "", "")
        return Result(0, "", "")


def _wsl_engine(tmp_path, monkeypatch):
    from agent.bot_computers import engines

    fake = FakeWsl()
    engine = engines.WslPodmanEngine(fake, tmp_path / "wsl")
    monkeypatch.setattr(engines.WslPodmanEngine, "wsl", staticmethod(lambda: "wsl.exe"))
    rootfs = tmp_path / "alpine.tar.gz"
    rootfs.write_bytes(b"x")
    monkeypatch.setattr(engines, "ensure_rootfs", lambda target: rootfs)
    return engines, engine, fake


def test_wsl_engine_needs_setup_until_its_linux_system_exists(tmp_path, monkeypatch):
    _, engine, _ = _wsl_engine(tmp_path, monkeypatch)
    assert engine.state() == "setup_needed"


def test_wsl_setup_creates_a_locked_down_system_with_podman(tmp_path, monkeypatch):
    engines, engine, fake = _wsl_engine(tmp_path, monkeypatch)
    engine.setup()
    assert engine.state() == "running"
    flat = [" ".join(call) for call in fake.calls]
    assert any(call.startswith("wsl.exe --import vellum-computers") and call.endswith("--version 2") for call in flat)
    conf = next(call for call in flat if "/etc/wsl.conf" in call)
    assert "[automount]" in conf and "[interop]" in conf and conf.count("enabled=false") == 2
    assert any("apk add --no-cache podman" in call for call in flat)
    assert engine.command()[:6] == ["wsl.exe", "-d", "vellum-computers", "-u", "root", "--"]
    assert engine.command()[-1] == "podman"


def test_manager_reports_engine_setup_needed(tmp_path, monkeypatch):
    _, engine, _ = _wsl_engine(tmp_path, monkeypatch)
    computers = BotComputers(tmp_path / "s.json", engine=engine)
    status = computers.status("calendar")
    assert status["engine"] == "setup_needed" and status["engine_kind"] == "wsl"
    with pytest.raises(BotComputerError) as error:
        computers.start("calendar")
    assert error.value.code == "ENGINE_NOT_READY"


def test_a_computer_left_on_by_an_earlier_run_still_turns_off_when_idle(tmp_path):
    now = [1000.0]
    fake = FakeDocker()
    first = BotComputers(tmp_path / "s.json", runner=fake, docker="docker", clock=lambda: now[0])
    first._ensure_reaper = lambda: None
    first.start("calendar")
    first.start("indigo")
    first.stop("indigo")
    # The app restarts: a new manager knows nothing about what is running.
    later = BotComputers(tmp_path / "s.json", runner=fake, docker="docker", clock=lambda: now[0])
    later._ensure_reaper = lambda: None
    assert later.reap_idle() == []
    assert later.adopt_running() == ["calendar"]
    now[0] += IDLE_SECONDS + 1
    assert later.reap_idle() == ["calendar"]
    assert later.running() == []

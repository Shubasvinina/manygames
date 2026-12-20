import asyncio
import json
import os
import queue
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles


def bundle_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent.parent


BASE_DIR = bundle_dir()
WEB_DIR = BASE_DIR / "web"
CLOUD = os.environ.get("MG_CLOUD") == "1"
try:
    PORT = int(os.environ.get("PORT", "8000"))
except ValueError:
    PORT = 8000

ROOMS = {}
PUBLIC_URL = None
TUNNEL_PROC = None
TUNNEL_THREAD = None
TUNNEL_STARTING = False
TUNNEL_ERROR = None
TUNNEL_STAGE = None
TUNNEL_STOP = False
TUNNEL_URL = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
LOOP = None

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_PLAYERS = 4
HOST_OFFLINE_GRACE = 30.0
PLAYER_OFFLINE_GRACE = 30.0
TUNNEL_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")
SSH_TUNNEL_RE = re.compile(r"https://[a-z0-9.-]+\.lhr\.life")


def new_code() -> str:
    while True:
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(4))
        if code not in ROOMS:
            return code


async def send_json(ws, obj) -> None:
    if ws is None:
        return
    try:
        await ws.send_text(json.dumps(obj, ensure_ascii=False))
    except Exception:
        pass


async def broadcast(room, msg, exclude=None) -> None:
    for pid in list(room["order"]):
        p = room["players"].get(pid)
        if p and p["online"] and p["ws"] is not None and pid != exclude:
            await send_json(p["ws"], msg)


def captain_of(room):
    if not room.get("host_only"):
        return None
    cap = room.get("captain")
    host = room.get("host")
    if cap and cap != host and cap in room.get("players", {}):
        return cap
    return None


def ensure_captain(room):
    if not room.get("host_only"):
        room["captain"] = None
        return None
    cap = captain_of(room)
    if cap:
        room["captain"] = cap
        return cap
    host = room.get("host")
    chosen = None
    for pid in room.get("order", []):
        if pid == host:
            continue
        p = room.get("players", {}).get(pid)
        if p and p.get("online"):
            chosen = pid
            break
    room["captain"] = chosen
    return chosen


def can_manage(room, pid) -> bool:
    if pid is None:
        return False
    if room.get("host_only"):
        leader = captain_of(room) or room.get("host")
        return pid == leader
    return pid == room.get("host")


def room_public(room) -> dict:
    code = room["code"]
    host_only = bool(room.get("host_only"))
    captain = captain_of(room)
    return {
        "code": code,
        "host": room["host"],
        "host_only": host_only,
        "captain": captain,
        "game": room["game"],
        "status": room["status"],
        "public_url": PUBLIC_URL,
        "direct_urls": [] if CLOUD else [f"http://{ip}:{PORT}/?room={code}" for ip in get_local_ips()],
        "players": [
            {
                "pid": pid,
                "name": room["players"][pid]["name"],
                "online": room["players"][pid]["online"],
                "host": pid == room["host"],
                "captain": bool(host_only and pid == captain),
                "playing": not host_only or pid != room["host"],
            }
            for pid in room["order"]
            if pid in room["players"]
        ],
    }


def candidate_dirs():
    dirs = []
    if getattr(sys, "frozen", False):
        dirs.append(Path(sys.executable).resolve().parent)
    else:
        dirs.append(BASE_DIR)
    local = os.environ.get("LOCALAPPDATA")
    if local:
        dirs.append(Path(local) / "ManyGames")
    return dirs


def find_cloudflared():
    for d in candidate_dirs():
        c = d / "cloudflared.exe"
        if c.is_file():
            return str(c)
    c = Path.cwd() / "cloudflared.exe"
    if c.is_file():
        return str(c)
    return shutil.which("cloudflared") or shutil.which("cloudflared.exe")


def writable_dir():
    for d in candidate_dirs():
        try:
            d.mkdir(parents=True, exist_ok=True)
            probe = d / (".mg_write_test_" + str(os.getpid()))
            probe.write_bytes(b"x")
            probe.unlink()
            return d
        except Exception:
            continue
    return None


def ensure_cloudflared_sync():
    exe = find_cloudflared()
    if exe:
        return exe
    d = writable_dir()
    if d is None:
        raise RuntimeError("нет папки, куда можно скачать cloudflared.exe")
    target = d / "cloudflared.exe"
    tmp = d / "cloudflared.exe.part"
    req = urllib.request.Request(TUNNEL_URL, headers={"User-Agent": "ManyGames/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp, open(tmp, "wb") as f:
        shutil.copyfileobj(resp, f)
    os.replace(tmp, target)
    return str(target)


def _terminate_proc(proc):
    if proc is None:
        return
    try:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except Exception:
                proc.kill()
    except Exception:
        pass


def _line_reader(proc, q):
    stream = proc.stderr if proc.stderr is not None else proc.stdout
    try:
        for line in stream:
            q.put(line)
    except Exception:
        pass
    q.put(None)


def _publish(url):
    global PUBLIC_URL, TUNNEL_STAGE
    PUBLIC_URL = url
    TUNNEL_STAGE = None
    print(f"Туннель: {url}", flush=True)
    if LOOP is not None:
        try:
            LOOP.call_soon_threadsafe(
                lambda u=url: asyncio.create_task(broadcast_all({"type": "tunnel", "url": u}))
            )
        except Exception:
            pass


def _clear_public():
    global PUBLIC_URL
    PUBLIC_URL = None
    if LOOP is not None:
        try:
            LOOP.call_soon_threadsafe(
                lambda: asyncio.create_task(broadcast_all({"type": "tunnel", "url": None}))
            )
        except Exception:
            pass


def _wait_process_exit(proc, q):
    while True:
        try:
            line = q.get(timeout=1.0)
        except queue.Empty:
            if proc.poll() is not None:
                break
            continue
        if line is None:
            break


def _run_cloudflared(exe):
    global TUNNEL_PROC, TUNNEL_STAGE
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        [exe, "tunnel", "--url", f"http://127.0.0.1:{PORT}", "--no-autoupdate"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=flags,
    )
    TUNNEL_PROC = proc
    q = queue.Queue()
    threading.Thread(target=_line_reader, args=(proc, q), daemon=True).start()
    url = None
    registered = False
    deadline = time.time() + 35
    while True:
        wait = 0.5
        if not registered or url is None:
            remaining = deadline - time.time()
            if remaining <= 0:
                break
            wait = min(wait, remaining)
        try:
            line = q.get(timeout=wait)
        except queue.Empty:
            if proc.poll() is not None:
                break
            continue
        if line is None:
            break
        if url is None:
            m = TUNNEL_RE.search(line)
            if m:
                url = m.group(0)
        if "Registered tunnel connection" in line:
            registered = True
        if registered and url:
            _publish(url)
            _wait_process_exit(proc, q)
            _clear_public()
            _terminate_proc(proc)
            return url
    _terminate_proc(proc)
    return None


def _find_ssh():
    found = shutil.which("ssh")
    if found:
        return found
    for candidate in (
        r"C:\Windows\System32\OpenSSH\ssh.exe",
        r"C:\Program Files\Git\usr\bin\ssh.exe",
    ):
        if Path(candidate).is_file():
            return candidate
    return None


def _health_loop(proc):
    fails = 0
    while proc.poll() is None and not TUNNEL_STOP:
        time.sleep(20)
        if proc.poll() is not None or TUNNEL_STOP:
            break
        url = PUBLIC_URL
        if not url:
            continue
        ok = False
        try:
            req = urllib.request.Request(url + "/api/status", headers={"User-Agent": "ManyGames-health"})
            with urllib.request.urlopen(req, timeout=12) as resp:
                if resp.status == 200 and b'"port"' in resp.read():
                    ok = True
        except Exception:
            ok = False
        if ok:
            fails = 0
        else:
            fails += 1
            if fails >= 2:
                print("Туннель не отвечает — пересоздаю", flush=True)
                _terminate_proc(proc)
                return


def _run_ssh():
    global TUNNEL_PROC, TUNNEL_STAGE
    ssh = _find_ssh()
    if not ssh:
        return None
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        [
            ssh,
            "-o", "StrictHostKeyChecking=no",
            "-o", "UserKnownHostsFile=NUL",
            "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3",
            "-o", "BatchMode=yes",
            "-o", "ExitOnForwardFailure=yes",
            "-R", f"80:127.0.0.1:{PORT}",
            "nokey@localhost.run",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=flags,
    )
    TUNNEL_PROC = proc
    q = queue.Queue()
    threading.Thread(target=_line_reader, args=(proc, q), daemon=True).start()
    deadline = time.time() + 25
    url = None
    health_started = False
    while True:
        try:
            line = q.get(timeout=0.5)
        except queue.Empty:
            if proc.poll() is not None:
                break
            if url is None and time.time() > deadline:
                break
            continue
        if line is None:
            break
        m = SSH_TUNNEL_RE.search(line)
        if m:
            new_url = m.group(0)
            if new_url != url:
                url = new_url
                _publish(url)
                if not health_started:
                    health_started = True
                    threading.Thread(target=_health_loop, args=(proc,), daemon=True).start()
    if url:
        _clear_public()
    _terminate_proc(proc)
    return url


def start_tunnel():
    global TUNNEL_STARTING, TUNNEL_ERROR, TUNNEL_STAGE, TUNNEL_STOP
    if PUBLIC_URL:
        return {"url": PUBLIC_URL}
    if TUNNEL_ERROR and not TUNNEL_STARTING and TUNNEL_PROC is None:
        err = TUNNEL_ERROR
        TUNNEL_ERROR = None
        return {"error": err}
    if TUNNEL_STARTING or (TUNNEL_PROC is not None and TUNNEL_PROC.poll() is None):
        return {"status": "starting", "stage": TUNNEL_STAGE}
    TUNNEL_STARTING = True
    TUNNEL_ERROR = None
    TUNNEL_STOP = False
    TUNNEL_STAGE = "start"
    threading.Thread(target=_tunnel_worker, daemon=True).start()
    return {"status": "starting", "stage": TUNNEL_STAGE}


def _tunnel_worker():
    global TUNNEL_STARTING, TUNNEL_ERROR, TUNNEL_STAGE, TUNNEL_PROC
    try:
        ssh_fails = 0
        while True:
            TUNNEL_STAGE = "start"
            url = None
            if _find_ssh() and not TUNNEL_STOP:
                try:
                    url = _run_ssh()
                except Exception:
                    _terminate_proc(TUNNEL_PROC)
            if TUNNEL_STOP:
                break
            if url:
                ssh_fails = 0
                time.sleep(2)
                continue
            if _find_ssh() and not TUNNEL_STOP and ssh_fails < 3:
                ssh_fails += 1
                time.sleep(3)
                continue
            exe = find_cloudflared()
            if not exe and not TUNNEL_STOP:
                TUNNEL_STAGE = "download"
                try:
                    exe = ensure_cloudflared_sync()
                except Exception:
                    exe = None
            if exe and not TUNNEL_STOP:
                TUNNEL_STAGE = "start"
                try:
                    url = _run_cloudflared(exe)
                except Exception:
                    _terminate_proc(TUNNEL_PROC)
            if TUNNEL_STOP:
                break
            if url:
                time.sleep(2)
                continue
            TUNNEL_ERROR = "Не удалось открыть туннель: localhost.run и Cloudflare не ответили. Проверьте интернет и фаервол."
            break
    except Exception as e:
        TUNNEL_ERROR = "Ошибка туннеля: " + str(e)[:200]
    finally:
        TUNNEL_STAGE = None
        TUNNEL_STARTING = False
        TUNNEL_PROC = None


def restart_tunnel():
    global PUBLIC_URL, TUNNEL_STOP
    _terminate_proc(TUNNEL_PROC)
    PUBLIC_URL = None
    if LOOP is not None:
        try:
            LOOP.call_soon_threadsafe(
                lambda: asyncio.create_task(broadcast_all({"type": "tunnel", "url": None}))
            )
        except Exception:
            pass
    return {"status": "restarting"}


def stop_tunnel():
    global TUNNEL_PROC, PUBLIC_URL, TUNNEL_ERROR, TUNNEL_STOP
    TUNNEL_STOP = True
    _terminate_proc(TUNNEL_PROC)
    TUNNEL_PROC = None
    PUBLIC_URL = None
    TUNNEL_ERROR = None


async def broadcast_all(msg) -> None:
    for room in list(ROOMS.values()):
        await broadcast(room, msg)


def delete_room(room) -> None:
    ROOMS.pop(room["code"], None)


async def cleanup_rooms() -> None:
    now = time.time()
    for room in list(ROOMS.values()):
        changed = False
        host = room["host"]
        if host:
            hp = room["players"].get(host)
            if hp and not hp["online"] and hp.get("offline_since") and now - hp["offline_since"] > HOST_OFFLINE_GRACE:
                await broadcast(room, {"type": "roomClosed", "reason": "Хост отключился"})
                delete_room(room)
                continue
        for pid in list(room["order"]):
            p = room["players"].get(pid)
            if p and not p["online"] and p.get("offline_since") and now - p["offline_since"] > PLAYER_OFFLINE_GRACE:
                room["order"].remove(pid)
                room["players"].pop(pid, None)
                changed = True
        if not room["order"]:
            if now - room.get("created", now) > 60:
                delete_room(room)
            continue
        if changed:
            if room["status"] == "playing" and len(room["order"]) == 0:
                delete_room(room)
                continue
            ensure_captain(room)
            await broadcast(room, {"type": "room", "room": room_public(room)})


@asynccontextmanager
async def lifespan(app: FastAPI):
    global LOOP
    LOOP = asyncio.get_running_loop()
    task = asyncio.create_task(cleanup_loop())
    if not CLOUD:
        start_tunnel()
    try:
        yield
    finally:
        task.cancel()
        stop_tunnel()


async def cleanup_loop():
    while True:
        try:
            await asyncio.sleep(5)
            await cleanup_rooms()
        except asyncio.CancelledError:
            break
        except Exception:
            pass


app = FastAPI(lifespan=lifespan)


@app.middleware("http")
async def log_api_requests(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        print(f"[api] {request.method} {request.url.path} -> {response.status_code}", flush=True)
    return response


@app.post("/api/rooms")
async def create_room():
    code = new_code()
    ROOMS[code] = {
        "code": code,
        "host": None,
        "players": {},
        "order": [],
        "status": "lobby",
        "game": None,
        "host_only": False,
        "captain": None,
        "created": time.time(),
    }
    return {"code": code}


@app.get("/api/rooms/{code}")
async def get_room(code: str):
    room = ROOMS.get(code.upper().strip())
    if not room:
        return JSONResponse({"exists": False}, status_code=404)
    return {
        "exists": True,
        "status": room["status"],
        "count": len(room["order"]),
        "hostOnline": bool(room["host"] and room["players"].get(room["host"], {}).get("online")),
    }


@app.post("/api/tunnel/restart")
async def api_tunnel_restart():
    if CLOUD:
        return {"error": "Туннель в облачном режиме не нужен", "disabled": True}
    return restart_tunnel()


@app.post("/api/tunnel")
async def api_tunnel():
    if CLOUD:
        return {"error": "Туннель в облачном режиме не нужен", "disabled": True}
    if PUBLIC_URL:
        return {"url": PUBLIC_URL}
    return start_tunnel()


def get_local_ips():
    ips = []
    try:
        _, _, addrs = socket.gethostbyname_ex(socket.gethostname())
        ips.extend(addrs)
    except Exception:
        pass
    for target in (("8.8.8.8", 80), ("192.168.0.1", 80)):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                s.connect(target)
                ips.append(s.getsockname()[0])
            finally:
                s.close()
        except Exception:
            pass
    result = []
    for ip in ips:
        if ip.startswith(("127.", "169.254.", "0.")) or ip in result:
            continue
        result.append(ip)
    return result


def get_lan_ip():
    for ip in get_local_ips():
        if not ip.startswith("26."):
            return ip
    return None


@app.get("/healthz")
async def healthz():
    return {"ok": True}


@app.get("/api/status")
async def api_status():
    ips = [] if CLOUD else get_local_ips()
    lan_ip = None if CLOUD else get_lan_ip()
    return {
        "cloud": CLOUD,
        "public_url": None if CLOUD else PUBLIC_URL,
        "rooms": len(ROOMS),
        "port": PORT,
        "lan_url": f"http://{lan_ip}:{PORT}" if lan_ip else None,
        "lan_urls": [f"http://{ip}:{PORT}" for ip in ips],
        "ips": ips,
    }


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    room = None
    pid = None
    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            t = msg.get("type")

            if t == "hello" and room is None:
                code = str(msg.get("code", "")).upper().strip()
                pid = str(msg.get("pid", ""))[:64]
                name = "".join(ch for ch in str(msg.get("name", "")).strip() if ch.isprintable())[:24] or "Игрок"
                room = ROOMS.get(code)
                if not pid:
                    await send_json(ws, {"type": "error", "message": "Ошибка подключения"})
                    await ws.close()
                    return
                if room is None:
                    await send_json(ws, {"type": "error", "message": "Комната не найдена"})
                    await ws.close()
                    return
                existing = room["players"].get(pid)
                if existing:
                    old_ws = existing.get("ws")
                    if old_ws is not None and old_ws is not ws:
                        try:
                            await old_ws.close()
                        except Exception:
                            pass
                    existing["name"] = name
                    existing["online"] = True
                    existing["ws"] = ws
                    existing["offline_since"] = None
                else:
                    if room["status"] == "playing":
                        await send_json(ws, {"type": "error", "message": "В комнате уже идёт игра"})
                        await ws.close()
                        return
                    if len(room["order"]) >= MAX_PLAYERS + (1 if room.get("host_only") else 0):
                        await send_json(ws, {"type": "error", "message": "Комната заполнена (максимум 4 игрока)"})
                        await ws.close()
                        return
                    room["players"][pid] = {
                        "pid": pid,
                        "name": name,
                        "online": True,
                        "ws": ws,
                        "offline_since": None,
                    }
                    room["order"].append(pid)
                    if room["host"] is None:
                        room["host"] = pid
                ensure_captain(room)
                await send_json(
                    ws,
                    {"type": "welcome", "pid": pid, "host": room["host"], "room": room_public(room)},
                )
                await broadcast(room, {"type": "room", "room": room_public(room)})
                continue

            if room is None or pid is None:
                continue

            if t == "signal":
                target = str(msg.get("to", ""))
                if target in room["players"] and target != pid:
                    tp = room["players"][target]
                    if tp["online"] and tp["ws"] is not None:
                        await send_json(tp["ws"], {"type": "signal", "from": pid, "data": msg.get("data")})
            elif t == "relay":
                target = str(msg.get("to", ""))
                if target in room["players"] and target != pid:
                    tp = room["players"][target]
                    if tp["online"] and tp["ws"] is not None:
                        await send_json(tp["ws"], {"type": "relay", "from": pid, "data": msg.get("data")})
            elif t == "setHostOnly":
                if pid == room["host"] and room["status"] == "lobby":
                    enabled = bool(msg.get("enabled"))
                    guest_count = sum(1 for p in room["order"] if p != room["host"])
                    if not enabled and guest_count >= MAX_PLAYERS:
                        await send_json(ws, {
                            "type": "error",
                            "message": "Нельзя вернуться в игру: уже 4 игрока",
                        })
                        continue
                    room["host_only"] = enabled
                    ensure_captain(room)
                    await broadcast(room, {"type": "room", "room": room_public(room)})
            elif t == "setGame":
                if can_manage(room, pid) and room["status"] == "lobby":
                    game = msg.get("game")
                    room["game"] = str(game) if game else None
                    await broadcast(room, {"type": "room", "room": room_public(room)})
            elif t == "start":
                if can_manage(room, pid) and room["status"] == "lobby":
                    game = msg.get("game") or room["game"]
                    if not game:
                        await send_json(ws, {"type": "error", "message": "Выберите игру"})
                        continue
                    player_pids = [
                        p for p in room["order"]
                        if not room.get("host_only") or p != room["host"]
                    ]
                    if len(player_pids) < 2:
                        await send_json(ws, {"type": "error", "message": "Нужно хотя бы 2 игрока"})
                        continue
                    if any(not room["players"][p]["online"] for p in player_pids):
                        await send_json(ws, {"type": "error", "message": "Все игроки должны быть онлайн"})
                        continue
                    room["game"] = game
                    room["status"] = "playing"
                    players = [
                        {"pid": p, "name": room["players"][p]["name"]}
                        for p in player_pids
                    ]
                    await broadcast(
                        room,
                        {
                            "type": "started",
                            "game": game,
                            "players": players,
                            "host": room["host"],
                            "room": room_public(room),
                        },
                    )
            elif t == "toLobby":
                if can_manage(room, pid) and room["status"] == "playing":
                    room["status"] = "lobby"
                    await broadcast(room, {"type": "lobby", "room": room_public(room)})
            elif t == "leave":
                if pid == room["host"]:
                    await broadcast(room, {"type": "roomClosed", "reason": "Хост закрыл комнату"}, exclude=pid)
                    delete_room(room)
                else:
                    if pid in room["players"]:
                        room["players"].pop(pid, None)
                        if pid in room["order"]:
                            room["order"].remove(pid)
                    ensure_captain(room)
                    await broadcast(room, {"type": "room", "room": room_public(room)})
                await send_json(ws, {"type": "left"})
                room = None
                pid = None
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if room is not None and pid is not None:
            p = room["players"].get(pid)
            if p is not None and p.get("ws") is ws:
                p["online"] = False
                p["ws"] = None
                p["offline_since"] = time.time()
                try:
                    await broadcast(room, {"type": "room", "room": room_public(room)})
                except Exception:
                    pass


if WEB_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")


def find_port(preferred=8000, attempts=30) -> int:
    for port in range(preferred, preferred + attempts):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("0.0.0.0", port))
                return port
            except OSError:
                continue
    return preferred


def main():
    global PORT
    if CLOUD:
        uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="info")
        return
    PORT = find_port()
    url = f"http://localhost:{PORT}"

    def open_browser():
        try:
            webbrowser.open(url)
        except Exception:
            pass

    print(f"ManyGames запущен: {url}", flush=True)
    print("Остановить сервер: Ctrl+C в этом окне или закройте его.", flush=True)
    if "--no-browser" not in sys.argv:
        threading.Timer(1.2, open_browser).start()
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning")


if __name__ == "__main__":
    main()

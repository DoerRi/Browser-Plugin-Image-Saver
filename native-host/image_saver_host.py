#!/usr/bin/env python3
"""
Native-Messaging-Helper für das Firefox-Add-on "Image Saver".

Firefox-Add-ons dürfen nur ins Download-Verzeichnis schreiben. Dieser kleine
Helper schreibt die Dateien stattdessen in einen beliebigen Ordner (Linux,
Windows, macOS). Er benötigt nur Python 3 (Standardbibliothek).

Protokoll: JSON-Nachrichten mit 4-Byte-Längenpräfix über stdin/stdout.
Anfragen:
  {"id", "type": "ping"}
  {"id", "type": "check",   "root": "<Pfad>"}
  {"id", "type": "pick",    "initial": "<Pfad>"}
  {"id", "type": "prepare", "root": "<Pfad>", "folder": "<Name>"}
  {"id", "type": "write",   "root": "<Pfad>", "path": "a/b.jpg", "data": "<base64>"}
Antworten: {"id", "ok": true, ...} oder {"id", "ok": false, "error": "..."}
"""
import base64
import json
import os
import platform
import shutil
import struct
import subprocess
import sys

VERSION = "1.0.0"

# stdout gehört ausschließlich dem Protokoll; versehentliche print()-Ausgaben
# (z. B. von tkinter) gehen nach stderr.
_out = sys.stdout.buffer
_in = sys.stdin.buffer
sys.stdout = sys.stderr

if os.name == "nt":
    import msvcrt
    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
    msvcrt.setmode(_out.fileno(), os.O_BINARY)


def read_message():
    raw = _in.read(4)
    if len(raw) < 4:
        return None
    (length,) = struct.unpack("=I", raw)
    data = _in.read(length)
    if len(data) < length:
        return None
    return json.loads(data.decode("utf-8"))


def send(obj):
    data = json.dumps(obj).encode("utf-8")
    _out.write(struct.pack("=I", len(data)))
    _out.write(data)
    _out.flush()


def expand_root(root):
    if not isinstance(root, str) or not root.strip():
        raise ValueError("Kein Zielordner angegeben.")
    path = os.path.expandvars(os.path.expanduser(root.strip()))
    if not os.path.isabs(path):
        raise ValueError("Der Zielordner muss ein absoluter Pfad sein: " + root)
    return os.path.normpath(path)


def fs(path):
    """Windows: Präfix für lange Pfade (>260 Zeichen)."""
    if os.name == "nt" and not path.startswith("\\\\?\\"):
        path = os.path.abspath(path)
        if path.startswith("\\\\"):
            return "\\\\?\\UNC\\" + path[2:]
        return "\\\\?\\" + path
    return path


def safe_relative(rel):
    """Relativen Pfad prüfen: keine '..', keine absoluten Pfade, keine Laufwerke."""
    if not isinstance(rel, str) or not rel:
        raise ValueError("Leerer Dateipfad.")
    parts = rel.replace("\\", "/").split("/")
    for p in parts:
        if p in ("", ".", "..") or ":" in p or p != p.strip() or p.endswith("."):
            raise ValueError("Ungültiger Dateipfad: " + rel)
    return parts


def target_path(root, rel):
    root = expand_root(root)
    full = os.path.normpath(os.path.join(root, *safe_relative(rel)))
    if os.path.commonpath([root, full]) != root:
        raise ValueError("Pfad liegt außerhalb des Zielordners.")
    return full


def do_check(msg):
    root = expand_root(msg.get("root"))
    os.makedirs(fs(root), exist_ok=True)
    probe = os.path.join(root, ".image-saver-test")
    with open(fs(probe), "wb") as f:
        f.write(b"ok")
    os.remove(fs(probe))
    return {"resolved": root}


def do_prepare(msg):
    root = expand_root(msg.get("root"))
    name = msg.get("folder")
    safe_relative(name)
    if "/" in name.replace("\\", "/"):
        raise ValueError("Ordnername darf keinen Pfad enthalten.")
    os.makedirs(fs(root), exist_ok=True)
    candidate, n = name, 1
    while os.path.exists(fs(os.path.join(root, candidate))):
        n += 1
        candidate = "%s (%d)" % (name, n)
    os.makedirs(fs(os.path.join(root, candidate, "images")))
    return {"folder": candidate, "resolved": os.path.join(root, candidate)}


def do_write(msg):
    full = target_path(msg.get("root"), msg.get("path"))
    os.makedirs(fs(os.path.dirname(full)), exist_ok=True)
    data = base64.b64decode(msg.get("data") or "")
    with open(fs(full), "wb") as f:
        f.write(data)
    return {"path": full, "bytes": len(data)}


def do_pick(msg):
    initial = msg.get("initial") or ""
    try:
        initial = expand_root(initial) if initial else os.path.expanduser("~")
    except ValueError:
        initial = os.path.expanduser("~")
    if not os.path.isdir(initial):
        initial = os.path.expanduser("~")

    path = None
    try:
        import tkinter
        from tkinter import filedialog
        tk = tkinter.Tk()
        tk.withdraw()
        try:
            tk.attributes("-topmost", True)
        except Exception:
            pass
        path = filedialog.askdirectory(initialdir=initial, title="Zielordner wählen", mustexist=False)
        tk.destroy()
    except Exception as e:  # tkinter fehlt oder kein Display
        if platform.system() == "Linux":
            if shutil.which("zenity"):
                r = subprocess.run(["zenity", "--file-selection", "--directory", "--title=Zielordner wählen",
                                    "--filename=" + initial.rstrip("/") + "/"],
                                   capture_output=True, text=True)
                path = r.stdout.strip()
            elif shutil.which("kdialog"):
                r = subprocess.run(["kdialog", "--getexistingdirectory", initial], capture_output=True, text=True)
                path = r.stdout.strip()
            else:
                raise RuntimeError("Kein Ordnerdialog verfügbar (%s). Pfad bitte von Hand eintragen." % e)
        else:
            raise RuntimeError("Kein Ordnerdialog verfügbar (%s). Pfad bitte von Hand eintragen." % e)
    return {"path": os.path.normpath(path) if path else "", "cancelled": not path}


def do_ping(_msg):
    return {"version": VERSION, "platform": platform.system(), "home": os.path.expanduser("~"),
            "python": platform.python_version()}


HANDLERS = {"ping": do_ping, "check": do_check, "pick": do_pick, "prepare": do_prepare, "write": do_write}


def main():
    while True:
        msg = read_message()
        if msg is None:
            return
        reply = {"id": msg.get("id")}
        try:
            handler = HANDLERS.get(msg.get("type"))
            if not handler:
                raise ValueError("Unbekannter Nachrichtentyp: %r" % msg.get("type"))
            reply.update(handler(msg))
            reply["ok"] = True
        except Exception as e:
            reply["ok"] = False
            reply["error"] = "%s: %s" % (type(e).__name__, e)
        send(reply)


if __name__ == "__main__":
    main()

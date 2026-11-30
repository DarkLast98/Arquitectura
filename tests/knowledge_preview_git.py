"""Serve a synthetic Git object set through the GitHub REST endpoints used by preview."""
from hashlib import sha1
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import base64
import json
import ssl

TIP = "e" * 40
ROOT = "d" * 40
FOLDER = "c" * 40
PREFIX = "/repos/aip-test/knowledge-demo"
GOOD = """---
id: preview-ok
title: "Guía sintética"
owner: 00000000-0000-4000-8000-000000000002
category: a1
version: 1.0
language: es-CO
classification: internal
risk: D0
---

Contenido sintético M02 que no debe aparecer en la respuesta.
"""
FILES = {
    "guide.md": GOOD,
    "bad.md": GOOD.replace('title: "Guía sintética"', 'title: &title "Guía sintética"'),
    "conflict.md": GOOD.replace("preview-ok", "a1").replace("000000000002", "000000000001"),
    "newer.md": (GOOD.replace("preview-ok", "a1").replace("000000000002", "000000000001")
                 .replace("version: 1.0", "version: 2.0").replace("Guía sintética", "Manual sintético A edición 2")),
    "other.md": GOOD.replace("preview-ok", "preview-other"),
    "portal.md": (GOOD.replace("preview-ok", "portal-import").replace("000000000002", "000000000001")
                  .replace("Guía sintética", "Documento sintético de remediación")),
    "rollback-first.md": GOOD.replace("preview-ok", "rollback-first"),
    "rollback-second.md": GOOD.replace("preview-ok", "rollback-second"),
}


def blob_bytes(text):
    content = text.encode()
    sha = sha1(f"blob {len(content)}\0".encode() + content).hexdigest()
    return {"sha": sha, "size": len(content), "encoding": "base64", "content": base64.b64encode(content).decode()}


BLOBS = {path: blob_bytes(text) for path, text in FILES.items()}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, _format, *args):
        pass

    def do_GET(self):
        route = self.path.removeprefix(PREFIX)
        match route:
            case "/health":
                response = {}
            case "/git/ref/heads/main":
                response = {"ref": "refs/heads/main", "object": {"type": "commit", "sha": TIP}}
            case "/git/ref/heads/unavailable":
                self.send_error(503)
                return
            case path if path.startswith("/compare/"):
                response = {"status": "diverged"}
            case path if path == "/git/commits/" + TIP:
                response = {"sha": TIP, "tree": {"sha": ROOT}}
            case path if path == "/git/trees/" + ROOT:
                response = {"sha": ROOT, "truncated": False, "tree": [
                    {"path": "docs", "sha": FOLDER, "type": "tree", "mode": "040000"}
                ]}
            case path if path == "/git/trees/" + FOLDER:
                response = {"sha": FOLDER, "truncated": False, "tree": [
                    {"path": file, "sha": blob["sha"], "size": blob["size"], "type": "blob", "mode": "100644"}
                    for file, blob in BLOBS.items()
                ] + [{"path": "link.md", "sha": "f" * 40, "type": "blob", "mode": "120000"}]}
            case path if path.startswith("/git/blobs/"):
                response = next((blob for blob in BLOBS.values() if path == "/git/blobs/" + blob["sha"]), None)
            case _:
                response = None
        if response is None:
            self.send_error(404)
            return
        data = json.dumps(response).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("", 443), Handler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain("/state/tls/git-fixture.crt", "/state/tls/git-fixture.key")
    server.socket = context.wrap_socket(server.socket, server_side=True)
    server.serve_forever()

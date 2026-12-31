"""Loopback-only development room. Run via start.py."""
import asyncio
import os
import re
import threading
import sys
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SITE = Path(__file__).resolve().parents[1] / 'output/site'
CHANGELOG = Path(__file__).resolve().parents[1] / 'src/changelog.json'
DEFAULT_ORIGINS = 'http://127.0.0.1:18784 http://localhost:18784 https://zhhf.zlyang.dpdns.org'
os.environ.setdefault('CAMPUS_PRIVATE', '1')
os.environ.setdefault('CAMPUS_FOOTBALL', '1')
os.environ.setdefault('CAMPUS_VISITS', '1')
os.environ.setdefault('CAMPUS_PORT', '18785')
os.environ.setdefault('CAMPUS_ORIGINS', DEFAULT_ORIGINS)
import server
from visits import tracker as visit_tracker, start_admin_server


class Local(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kw):
        super().__init__(*args, directory=str(SITE), **kw)

    def send_head(self):
        path = self.path.split('?')[0]
        if path == '/changelog.json':
            if not CHANGELOG.is_file():
                self.send_error(404)
                return
            data = CHANGELOG.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-cache')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            import io
            return io.BytesIO(data)
        if path in ('/', '/campus', '/campus/'):
            if self.command == 'GET':
                visit_tracker.record_page(self.headers, self.client_address[0], path)
            self.path = '/index.html'
        elif re.fullmatch(r'/(campus-[a-f0-9]{16}\.glb|tour-[a-f0-9]{16}\.js)', path):
            self.path = path+'.gz'
        else:
            self.send_error(404)
            return
        return super().send_head()

    def guess_type(self, path):
        if path.endswith('.js.gz'):
            return 'application/javascript'
        if path.endswith('.glb.gz'):
            return 'model/gltf-binary'
        return super().guess_type(path)

    def end_headers(self):
        if self.path.endswith('.gz'):
            self.send_header('Content-Encoding', 'gzip')
            self.send_header('Cache-Control', 'public, max-age=31536000, immutable')
        else:
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    url = 'http://127.0.0.1:18784/'
    admin_port = int(os.getenv('CAMPUS_ADMIN_PORT', '18786'))
    if not (SITE/'index.html').is_file():
        raise SystemExit('Run python start.py first')
    admin_http = start_admin_server(admin_port)
    print(f'访问历史面板（仅本机）: http://127.0.0.1:{admin_port}/', flush=True)
    with ThreadingHTTPServer(('127.0.0.1',18784), Local) as http:
        threading.Thread(target=http.serve_forever,daemon=True).start()
        print(url, flush=True)
        if '--open' in sys.argv:
            webbrowser.open(url)
        try:
            asyncio.run(server.main())
        except KeyboardInterrupt:
            pass
        finally:
            admin_http.shutdown()
            admin_http.server_close()

"""Run the game locally:  python3 serve.py  ->  http://localhost:8000/src/asg5.html"""
import functools
import http.server
import os

PORT = 8000
ROOT = os.path.dirname(os.path.abspath(__file__))


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    # Without this the browser can keep old copies of the .js files after an edit
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    handler = functools.partial(NoCacheHandler, directory=ROOT)
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler) as server:
        print(f"Game running at http://localhost:{PORT}/src/asg5.html")
        server.serve_forever()

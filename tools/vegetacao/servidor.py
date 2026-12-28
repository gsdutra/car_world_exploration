import http.server,os,sys
B=os.path.dirname(os.path.abspath(__file__)); R=os.path.join(B,'../../node_modules/three')
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(s,p):
        p=p.split('?')[0]
        assert '..' not in p
        return R+p[6:] if p.startswith('/three/') else B+p
    def do_POST(s):
        n=os.path.basename(s.path); d=s.rfile.read(int(s.headers['Content-Length'])); open(f'{B}/saida/{n}','wb').write(d); s.send_response(200); s.end_headers()
    def log_message(s,*a): pass
os.makedirs(B+'/saida',exist_ok=True)
http.server.ThreadingHTTPServer(('127.0.0.1',5191),H).serve_forever()

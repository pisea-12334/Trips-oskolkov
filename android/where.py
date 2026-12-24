import json, sys, urllib.request, socket, os, base64, struct
t = [x for x in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json')) if x['type'] == 'page'][0]
path = t['webSocketDebuggerUrl'].split('9222', 1)[1]
s = socket.create_connection(('127.0.0.1', 9222), 20)
s.sendall(('GET %s HTTP/1.1\r\nHost: 127.0.0.1:9222\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n' % (path, base64.b64encode(os.urandom(16)).decode())).encode())
buf = b''
while b'\r\n\r\n' not in buf: buf += s.recv(4096)
buf = buf.split(b'\r\n\r\n', 1)[1]
js = "(()=>{const e=document.getElementById(%s);if(!e)return'';e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),k=devicePixelRatio;return Math.round((r.x+r.width/2)*k)+' '+Math.round((r.y+r.height/2)*k)})()" % json.dumps(sys.argv[1])
m = json.dumps({'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': js}}).encode(); k = os.urandom(4)
s.sendall(b'\x81' + (bytes([0x80 | len(m)]) if len(m) < 126 else b'\xfe' + struct.pack('>H', len(m))) + k + bytes(c ^ k[i % 4] for i, c in enumerate(m)))
def need(n):
    global buf
    while len(buf) < n: buf += s.recv(65536)
while True:
    need(2); n = buf[1] & 127; o = 2
    if n == 126: need(4); n = struct.unpack('>H', buf[2:4])[0]; o = 4
    elif n == 127: need(10); n = struct.unpack('>Q', buf[2:10])[0]; o = 10
    need(o + n); d = buf[o:o + n]; buf = buf[o + n:]
    try: r = json.loads(d)
    except ValueError: continue
    if r.get('id') == 1: print(r['result']['result'].get('value', '')); break

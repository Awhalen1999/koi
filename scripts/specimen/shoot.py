# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
#
# The half of scripts/picture.sh that runs in the VM: opens the installed Koi
# on a throwaway profile, 780 x 560, sets the scene and captures the window.
#
# The pages are served as https://specimen.koi, so the address field shows a
# plain address and a lock: this is Koi's proxy, answers for that host alone,
# and signs it with a certificate made for the run, trusted only by the
# throwaway profile.
import base64, http.server, json, os, socket, ssl, subprocess, sys, tempfile, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
scene, out = sys.argv[1:]
tmp = tempfile.mkdtemp()
at = lambda name: os.path.join(tmp, name)
run = lambda *args: subprocess.run(args, check=True, capture_output=True)

with open(at("conf"), "w") as f:
    f.write("[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\n"
            "[leaf]\nsubjectAltName=DNS:specimen.koi\nextendedKeyUsage=serverAuth\n")
run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=specimen",
    "-config", at("conf"), "-extensions", "ca", "-keyout", at("ca.key"), "-out", at("ca.pem"))
run("openssl", "req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=specimen.koi",
    "-config", at("conf"), "-keyout", at("key"), "-out", at("csr"))
run("openssl", "x509", "-req", "-in", at("csr"), "-CA", at("ca.pem"), "-CAkey", at("ca.key"), "-CAcreateserial",
    "-days", "2", "-extfile", at("conf"), "-extensions", "leaf", "-out", at("pem"))
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain(at("pem"), at("key"))


class Pages(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=HERE)

    def do_CONNECT(self):
        if self.path != "specimen.koi:443":
            return self.send_error(502)
        self.send_response(200)
        self.end_headers()
        self.connection = tls.wrap_socket(self.connection, server_side=True)
        self.rfile = self.connection.makefile("rb")
        self.wfile = self.connection.makefile("wb", buffering=0)
        self.close_connection = False

    def do_GET(self):
        if "." not in self.path:
            self.path += ".html"
        super().do_GET()

    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Pages)
server.daemon_threads = True
threading.Thread(target=server.serve_forever, daemon=True).start()

PORT = 2830
# Koi gets a home of its own with the profile listed in it, since a bare folder
# has no profiles (src/koi/profiles), and this Mac's Chrome to import from.
support = "Library/Application Support"
profile = at(f"{support}/Koi/Profiles/picture")
os.makedirs(profile)
os.symlink(os.path.expanduser(f"~/{support}/Google"), at(f"{support}/Google"))
with open(at(f"{support}/Koi/profiles.ini"), "w") as f:
    f.write("[Profile0]\nName=picture\nIsRelative=1\nPath=Profiles/picture\n")
with open(f"{profile}/user.js", "w") as f:
    for name, value in {
        "marionette.port": PORT,
        # A new profile opens on the setup (src/koi/onboarding).
        "koi.onboarding.done": True,
        "remote.prefs.recommended": False,
        "network.proxy.type": 1,
        "network.proxy.ssl": "127.0.0.1",
        "network.proxy.ssl_port": server.server_port,
        "network.proxy.no_proxies_on": "update.koi.surf",
    }.items():
        f.write(f"user_pref({json.dumps(name)}, {json.dumps(value)});\n")
koi = subprocess.Popen(
    ["/Applications/Koi.app/Contents/MacOS/koi", "--marionette", "--remote-allow-system-access",
     "--no-remote", "-P", "picture"],
    env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1", "HOME": tmp, "CFFIXED_USER_HOME": tmp},
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def receive(sock):
    size = b""
    while not size.endswith(b":"):
        size += sock.recv(1)
    data = b""
    while len(data) < int(size[:-1]):
        data += sock.recv(int(size[:-1]) - len(data))
    return json.loads(data)


def command(sock, name, params):
    data = json.dumps([0, 1, name, params]).encode()
    sock.sendall(b"%d:%s" % (len(data), data))
    _, _, error, result = receive(sock)
    if error:
        raise SystemExit(f"{name}: {error['message']}")
    return result.get("value")


SETUP = """
const window = Services.wm.getMostRecentWindow("navigator:browser");
const { gBrowser } = window;
const sleep = ms => new Promise(r => window.setTimeout(r, ms));
Cc["@mozilla.org/security/x509certdb;1"].getService(Ci.nsIX509CertDB)
  .addCertFromBase64(CA, "C,,");
window.moveTo(120, 90);
window.resizeTo(780, 560);
const open = name => gBrowser.addTab(`https://specimen.koi/${name}`, {
  triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
});
const blank = gBrowser.selectedTab;
const closeBlank = () => gBrowser.removeTab(blank);
"""
try:
    for _ in range(60):
        try:
            sock = socket.create_connection(("127.0.0.1", PORT))
            break
        except OSError:
            time.sleep(0.5)
    else:
        raise SystemExit("Koi did not start")
    receive(sock)
    time.sleep(2)
    command(sock, "WebDriver:NewSession", {"capabilities": {}})
    command(sock, "Marionette:SetContext", {"value": "chrome"})
    with open(at("ca.pem")) as f:
        ca = "".join(line.strip() for line in f if not line.startswith("---"))
    with open(scene) as f:
        script = (f"return (async () => {{ const CA = {json.dumps(ca)}; {SETUP}\n{f.read()}\n"
                  "window.focus(); await sleep(2500);"
                  "return [window.screenX, window.screenY, window.outerWidth, window.outerHeight].join(','); })()")
    rect = command(sock, "WebDriver:ExecuteScript", {"script": script, "args": [], "scriptTimeout": 60000})
    subprocess.run(["osascript", "-e", f'tell application "System Events" to set frontmost of '
                    f"(first process whose unix id is {koi.pid}) to true"], capture_output=True)
    time.sleep(1)
    run("screencapture", "-x", "-R", rect, out)
    print("Took", rect)
finally:
    koi.terminate()
    koi.wait(10)

"""Nothing in this project may reach an Overpass server: overpass-api.de answered "permanently banned" for this Mac on
2026-12-08. The guard must raise before a socket opens, whichever library asks."""
import socket
import urllib.request

import httpx
import pytest

import refuse_overpass
from refuse_overpass import OverpassRefused

HOSTS = ["overpass-api.de", "lz4.overpass-api.de", "z.overpass-api.de", "overpass.private.coffee", "overpass.kumi.systems",
         "OVERPASS-API.DE", "overpass-api.de."]
URLS = [f"https://{h}/api/interpreter" for h in HOSTS] + ["https://maps.mail.ru/osm/tools/overpass/api/interpreter",
                                                         "http://example.org/api/interpreter"]


@pytest.fixture
def guarded(monkeypatch):
    """The guard installed on top of a socket layer that records every connect and every name lookup (and never connects)."""
    opened: list = []
    looked_up: list = []
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, *a, **k: looked_up.append(host) or [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 9))])
    monkeypatch.setattr(socket.socket, "connect", lambda self, *a, **k: opened.append(a))
    import http.client
    import requests.adapters
    import urllib3.connection
    for owner, name in ((httpx.Client, "send"), (httpx.AsyncClient, "send"), (socket, "gethostbyname"), (socket, "create_connection"),
                        (socket.socket, "connect"), (http.client.HTTPConnection, "connect"), (urllib3.connection.HTTPConnection, "_new_conn"),
                        (requests.adapters.HTTPAdapter, "send")):
        monkeypatch.setattr(owner, name, getattr(owner, name))   # so teardown restores whatever install() wraps
    monkeypatch.setattr(refuse_overpass, "_installed", False)
    refuse_overpass.install()
    return opened, looked_up


@pytest.mark.parametrize("url", URLS)
def test_httpx_requests_to_an_overpass_url_raise_before_any_lookup_or_socket(guarded, url):
    opened, looked_up = guarded
    with httpx.Client() as client, pytest.raises(OverpassRefused):
        client.post(url, data={"data": "[out:json];node(1);out;"})
    with httpx.Client() as client, pytest.raises(OverpassRefused):
        client.get(url)
    assert opened == [] and looked_up == []


@pytest.mark.parametrize("host", HOSTS)
def test_name_lookups_and_connections_to_an_overpass_host_raise_for_any_library(guarded, host):
    opened, looked_up = guarded
    with pytest.raises(OverpassRefused):
        socket.getaddrinfo(host, 443)
    with pytest.raises(OverpassRefused):
        socket.create_connection((host, 443), timeout=1)
    with pytest.raises(OverpassRefused):
        urllib.request.urlopen(f"https://{host}/api/interpreter", timeout=1)
    assert opened == [] and looked_up == []


def test_other_hosts_still_resolve(guarded):
    _, looked_up = guarded
    socket.getaddrinfo("data.cityofnewyork.us", 443)
    assert looked_up == ["data.cityofnewyork.us"]


def test_install_twice_does_not_stack_wrappers(guarded):
    import http.client
    refuse_overpass.install()
    seen = (socket.getaddrinfo, socket.gethostbyname, http.client.HTTPConnection.connect, httpx.Client.send)
    refuse_overpass.install()
    assert (socket.getaddrinfo, socket.gethostbyname, http.client.HTTPConnection.connect, httpx.Client.send) == seen


def test_the_whole_test_session_is_guarded():
    """conftest installs the guard, so a test that forgets to mock Overpass fails loudly instead of calling out."""
    with pytest.raises(OverpassRefused):
        httpx.Client().post("https://overpass-api.de/api/interpreter", data={"data": "x"})


def test_a_library_that_swaps_the_hostname_for_an_ip_in_getaddrinfo_is_still_refused(guarded, monkeypatch):
    """osmnx resolves the host with gethostbyname, then makes getaddrinfo answer with that IP: the lookup guard never sees the
    name. The hostname layers (gethostbyname, http.client, urllib3, requests) must still refuse, with a tripwire under them."""
    import http.client
    import requests

    opened, looked_up = guarded
    real_getaddrinfo = socket.getaddrinfo                       # the guard's wrapper, as osmnx captures it
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, *a, **k: real_getaddrinfo("203.0.113.9" if host == "overpass-api.de" else host, *a, **k))
    with pytest.raises(OverpassRefused):
        socket.gethostbyname("overpass-api.de")
    with pytest.raises(OverpassRefused):
        requests.post("https://overpass-api.de/api/interpreter", data={"data": "x"}, timeout=1)
    with pytest.raises(OverpassRefused):
        http.client.HTTPSConnection("overpass-api.de", timeout=1).request("GET", "/api/status")
    with pytest.raises(OverpassRefused):
        urllib.request.urlopen("https://lz4.overpass-api.de/api/status", timeout=1)
    assert opened == [] and "203.0.113.9" not in looked_up


def test_a_raw_socket_connect_by_name_is_refused_and_a_github_page_about_overpass_is_not(guarded):
    opened, _ = guarded
    with pytest.raises(OverpassRefused):
        socket.socket().connect(("overpass-api.de", 443))
    assert opened == []
    assert not refuse_overpass.is_overpass_url("https://github.com/drolbr/Overpass-API")
    assert refuse_overpass.is_overpass_url("https://maps.mail.ru/osm/tools/overpass/api/interpreter")


def test_importing_the_osm_reader_or_the_sources_installs_the_guard():
    """The pipeline (not just pytest's conftest) must be guarded: whoever runs 00-fetch-the-ground imports these."""
    import subprocess
    import sys
    code = ("import sys; sys.path.insert(0, '10-fetch-the-ground'); import read_the_sources, socket, httpx;"
            "assert getattr(socket.getaddrinfo, '__wrapped__', None) is not None, 'guard missing';"
            "import refuse_overpass; refuse_overpass.OverpassRefused")
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=str(__import__("pathlib").Path(__file__).resolve().parents[1]))
    assert r.returncode == 0, r.stderr

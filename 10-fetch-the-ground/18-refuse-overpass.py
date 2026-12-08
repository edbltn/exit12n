"""Refuse every Overpass server. overpass-api.de answered "permanently banned" for this Mac on 2026-12-08, and the
other public mirrors are not ours to lean on: OpenStreetMap is read from the local Geofabrik extract
(21-read-the-local-osm.py) instead. `install()` makes any request to an Overpass host raise `OverpassRefused` before a
name lookup or a socket opens, whichever library asks (httpx, requests, urllib, osmnx, a raw socket)."""
from __future__ import annotations

import functools
import socket
from urllib.parse import urlsplit

import httpx

WHERE_TO_LOOK = "Overpass is not used here: read OpenStreetMap from the local extract (read_the_local_osm.read_osm / ensure_extract)."
_installed = False


class OverpassRefused(RuntimeError):
    """Not an OSError on purpose: a client library turns OSErrors into 'connection failed' and retries the next mirror."""


def is_overpass_host(host: str | None) -> bool:
    return bool(host) and "overpass" in host.lower().rstrip(".")


def is_overpass_url(url: str) -> bool:
    """An Overpass host, or the shape every mirror shares: a path ending in /api/interpreter (or .../tools/overpass/...)."""
    parts = urlsplit(str(url))
    path = parts.path.lower().rstrip("/")
    return is_overpass_host(parts.hostname) or "/tools/overpass" in path or path.endswith("/api/interpreter")


def refuse(what: str) -> None:
    raise OverpassRefused(f"refusing {what}. {WHERE_TO_LOOK}")


def install() -> None:
    """Idempotent: wrap name lookups, socket connections and httpx's send once."""
    global _installed
    if _installed:
        return
    _installed = True
    real_getaddrinfo, real_create_connection = socket.getaddrinfo, socket.create_connection
    real_send, real_async_send = httpx.Client.send, httpx.AsyncClient.send

    @functools.wraps(real_getaddrinfo)
    def getaddrinfo(host, *args, **kwargs):
        if isinstance(host, (str, bytes)) and is_overpass_host(host.decode() if isinstance(host, bytes) else host):
            refuse(f"a name lookup of {host!r}")
        return real_getaddrinfo(host, *args, **kwargs)

    @functools.wraps(real_create_connection)
    def create_connection(address, *args, **kwargs):
        if is_overpass_host(address[0] if isinstance(address[0], str) else None):
            refuse(f"a connection to {address[0]!r}")
        return real_create_connection(address, *args, **kwargs)

    @functools.wraps(real_send)
    def send(self, request, *args, **kwargs):
        if is_overpass_url(str(request.url)):
            refuse(f"a request to {request.url}")
        return real_send(self, request, *args, **kwargs)

    @functools.wraps(real_async_send)
    async def async_send(self, request, *args, **kwargs):
        if is_overpass_url(str(request.url)):
            refuse(f"a request to {request.url}")
        return await real_async_send(self, request, *args, **kwargs)

    real_connect = socket.socket.connect

    @functools.wraps(real_connect)
    def connect(self, address, *args, **kwargs):
        if isinstance(address, tuple) and address and is_overpass_host(address[0] if isinstance(address[0], str) else None):
            refuse(f"a connection to {address[0]!r}")
        return real_connect(self, address, *args, **kwargs)

    socket.getaddrinfo, socket.create_connection, socket.socket.connect = getaddrinfo, create_connection, connect
    httpx.Client.send, httpx.AsyncClient.send = send, async_send
    _wrap_hostname_layers()


def _wrap_hostname_layers() -> None:
    """Layers that still hold the hostname after a library has swapped it for an IP in getaddrinfo (osmnx does: it resolves
    the host with gethostbyname, then makes getaddrinfo answer with that IP, so a lookup guard alone never sees the name)."""
    import http.client

    real_gethostbyname = socket.gethostbyname

    @functools.wraps(real_gethostbyname)
    def gethostbyname(host):
        if is_overpass_host(host):
            refuse(f"a name lookup of {host!r}")
        return real_gethostbyname(host)

    socket.gethostbyname = gethostbyname

    def guard_connect(cls, method: str) -> None:
        real = getattr(cls, method)

        @functools.wraps(real)
        def connect(self, *args, **kwargs):
            if is_overpass_host(getattr(self, "host", None)):
                refuse(f"a connection to {self.host!r}")
            return real(self, *args, **kwargs)

        setattr(cls, method, connect)

    guard_connect(http.client.HTTPConnection, "connect")
    try:
        import urllib3.connection
        guard_connect(urllib3.connection.HTTPConnection, "_new_conn")
    except ImportError:
        pass
    try:
        import requests.adapters
        real_adapter_send = requests.adapters.HTTPAdapter.send

        @functools.wraps(real_adapter_send)
        def adapter_send(self, request, *args, **kwargs):
            if is_overpass_url(request.url):
                refuse(f"a request to {request.url}")
            return real_adapter_send(self, request, *args, **kwargs)

        requests.adapters.HTTPAdapter.send = adapter_send
    except ImportError:
        pass

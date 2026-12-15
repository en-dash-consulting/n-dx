import asyncio
import datetime
import http.client
import os
import socket
import socketserver
import subprocess
import time
import urllib.request
from http.server import HTTPServer, ThreadingHTTPServer

import httpx
import requests
import uvicorn


def test_spawn():
    subprocess.run(["ls"])
    subprocess.check_output(["ls"])
    subprocess.Popen(["ls"])
    os.system("ls")
    os.popen("ls")
    os.spawnv(os.P_WAIT, "/bin/ls", ["ls"])


async def test_async_spawn():
    await asyncio.create_subprocess_exec("ls")


def test_bind():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen(1)
    HTTPServer(("127.0.0.1", 0), None)
    ThreadingHTTPServer(("127.0.0.1", 0), None)
    socketserver.TCPServer(("127.0.0.1", 0), None)
    uvicorn.run("app:app")


def test_network():
    requests.get("https://example.com")
    session = requests.Session()
    session.post("https://example.com")
    httpx.get("https://example.com")
    with httpx.Client() as client:
        client.get("https://example.com")
    urllib.request.urlopen("https://example.com")
    http.client.HTTPConnection("example.com")
    socket.create_connection(("example.com", 80))


async def test_in_process(app):
    async with httpx.AsyncClient(app=app) as client:
        await client.get("/")
    transported = httpx.Client(transport=httpx.ASGITransport(app=app))
    transported.get("/")


async def test_sleep():
    time.sleep(1)
    time.sleep(0)
    await asyncio.sleep(0.5)
    await asyncio.sleep(0)
    asyncio.sleep(1)


def test_wall_clock():
    time.time()
    time.monotonic()
    datetime.datetime.now()
    datetime.datetime.utcnow()


def test_shadowed(time):
    time.sleep(1)

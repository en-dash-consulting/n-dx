import subprocess as sp
from asyncio import sleep as nap
from datetime import datetime
from datetime import datetime as dt
from subprocess import run as sh
from time import monotonic as clock


async def test_aliases():
    sp.run(["ls"])
    sh(["ls"])
    await nap(1)
    clock()
    datetime.now()
    dt.utcnow()

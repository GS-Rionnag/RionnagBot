"""Tell the Node app to look at the database now.

Rows are the record. The app also sweeps its tables every 30 seconds, so a lost wake only delays.
"""

import logging

import aiohttp

log = logging.getLogger(__name__)
TOPICS = frozenset({"dm", "advert", "outbox"})
TIMEOUT = aiohttp.ClientTimeout(total=5)


class Link:
    def __init__(self, secret, node_port, session):
        self.secret = secret
        self.url = f"http://127.0.0.1:{node_port}/wake"
        self.session = session

    async def wake_node(self, topic):
        if topic not in TOPICS:
            raise ValueError("Unknown wake topic")
        if not self.secret:
            return False
        try:
            async with self.session.post(
                self.url, json={"topic": topic}, headers={"Authorization": f"Bearer {self.secret}"},
                allow_redirects=False, timeout=TIMEOUT,
            ) as response:
                if response.status == 204:
                    return True
                log.warning("The app refused a wake (%s)", response.status)
        except (aiohttp.ClientError, OSError, TimeoutError) as error:
            log.warning("Could not wake the app (%s)", type(error).__name__)
        return False

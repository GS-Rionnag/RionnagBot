"""Private sidecar settings, from the explicitly selected file, and the link to the app.

The link settings come from the environment: the supervisor makes the secret at each start.
"""

import os
import re
from dataclasses import dataclass, field

from dotenv import dotenv_values

# The server DMs are accepted from. It holds the advert channel and is not a team.
SCRIM_POST_GUILD_ID = 1238065957885448303
# Reasoning efforts the Codex CLI takes. `ultra` starts sub-agents, so it is not offered.
CODEX_EFFORTS = ("minimal", "low", "medium", "high", "xhigh", "max")


@dataclass(frozen=True)
class Settings:
    user_token: str | None = field(repr=False)
    sources: frozenset[int]
    advert_channel: int | None
    dm_source_guild: int
    dm_mutual_cache_seconds: int
    send_enabled: bool
    advert_dry_run: bool
    llm_enabled: bool
    codex_executable: str
    codex_model: str
    codex_effort: str
    llm_daily_calls: int
    browser_fallback: bool
    link_secret: str | None = field(repr=False)
    node_link_port: int


def snowflake(value):
    if not re.fullmatch(r"[0-9]{17,20}", value):
        raise ValueError("Expected a numeric Discord ID")
    return int(value)


def load_settings(path, *, environ=None):
    environ = os.environ if environ is None else environ
    if path.is_file():
        with path.open(encoding="utf-8-sig") as file:
            values = dotenv_values(stream=file, interpolate=False)
    else:
        values = {}

    def get(key, default=""):
        return (values.get(key) or "").strip() or default

    def enabled(key, default=False):
        value = get(key).lower()
        if not value:
            return default
        if value not in {"true", "false"}:
            raise ValueError(f"{key} must be true or false")
        return value == "true"

    def discord_id(key, value):
        try:
            return snowflake(value)
        except ValueError:
            raise ValueError(f"{key} must be a numeric Discord ID") from None

    def number(key, value, maximum):
        if not re.fullmatch(r"[0-9]{1,9}", value) or not 1 <= int(value) <= maximum:
            raise ValueError(f"{key} must be a whole number from 1 to {maximum}")
        return int(value)

    def effort(key, default):
        value = get(key).lower() or default
        if value not in CODEX_EFFORTS:
            raise ValueError(f"{key} must be one of {', '.join(CODEX_EFFORTS)}")
        return value

    token = None
    if enabled("DISCORD_USER_SESSION_ENABLED"):
        token = get("DISCORD_USER_TOKEN")
        if not token:
            raise ValueError("DISCORD_USER_TOKEN is required when the account session is enabled")
    send = enabled("ASSISTANT_SEND_ENABLED")
    if send and not token:
        raise ValueError("ASSISTANT_SEND_ENABLED requires DISCORD_USER_SESSION_ENABLED")

    sources = frozenset(
        discord_id("SCRIM_SOURCE_CHANNEL_IDS", value.strip())
        for value in get("SCRIM_SOURCE_CHANNEL_IDS").split(",") if value.strip()
    )
    advert = get("ADVERT_CHANNEL_ID")

    return Settings(
        user_token=token,
        sources=sources,
        advert_channel=discord_id("ADVERT_CHANNEL_ID", advert) if advert else None,
        dm_source_guild=discord_id(
            "DM_SOURCE_GUILD_ID", get("DM_SOURCE_GUILD_ID", str(SCRIM_POST_GUILD_ID))
        ),
        dm_mutual_cache_seconds=number(
            "DM_MUTUAL_CACHE_SECONDS", get("DM_MUTUAL_CACHE_SECONDS", "600"), 86_400
        ),
        send_enabled=send,
        advert_dry_run=enabled("ADVERT_DRY_RUN"),
        llm_enabled=enabled("SCRIM_LLM_ENABLED", True),
        codex_executable=get("CODEX_EXECUTABLE", "codex"),
        codex_model=get("CODEX_MODEL", "gpt-6.2-sol"),
        codex_effort=effort("CODEX_EFFORT", "medium"),
        llm_daily_calls=number(
            "SCRIM_LLM_DAILY_CALLS", get("SCRIM_LLM_DAILY_CALLS", "200"), 100_000
        ),
        browser_fallback=enabled("RIVALS_BROWSER_FALLBACK", True),
        link_secret=(environ.get("LINK_SECRET") or "").strip() or None,
        node_link_port=number(
            "NODE_LINK_PORT", (environ.get("NODE_LINK_PORT") or "").strip() or "8102", 65535
        ),
    )

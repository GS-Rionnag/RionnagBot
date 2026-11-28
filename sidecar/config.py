"""Private sidecar settings. Read only the explicitly selected file."""

import re
from dataclasses import dataclass, field

from dotenv import dotenv_values


@dataclass(frozen=True)
class Settings:
    user_token: str | None = field(repr=False)
    sources: frozenset[int]
    destination: int | None
    llm_enabled: bool
    codex_executable: str
    codex_model: str
    browser_fallback: bool


def snowflake(value):
    if not re.fullmatch(r"[0-9]{17,20}", value):
        raise ValueError("Expected a numeric Discord ID")
    return int(value)


def load_settings(path):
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

    token = None
    if enabled("DISCORD_USER_SESSION_ENABLED"):
        token = get("DISCORD_USER_TOKEN")
        if not token:
            raise ValueError("DISCORD_USER_TOKEN is required when the collector is enabled")

    try:
        sources = frozenset(snowflake(value.strip()) for value in get("SCRIM_SOURCE_CHANNEL_IDS").split(",")
                            if value.strip())
    except ValueError:
        raise ValueError("SCRIM_SOURCE_CHANNEL_IDS must contain comma-separated Discord IDs") from None

    destination = None
    if enabled("ADVERT_SEND_ENABLED"):
        if not token:
            raise ValueError("ADVERT_SEND_ENABLED requires DISCORD_USER_SESSION_ENABLED")
        try:
            destination = snowflake(get("SCRIM_ADVERT_CHANNEL_ID"))
        except ValueError:
            raise ValueError("SCRIM_ADVERT_CHANNEL_ID must be a numeric Discord ID") from None

    return Settings(
        token, sources, destination, enabled("SCRIM_LLM_ENABLED", True), get("CODEX_EXECUTABLE", "codex"),
        get("CODEX_MODEL", "gpt-5.5"), enabled("RIVALS_BROWSER_FALLBACK", True),
    )

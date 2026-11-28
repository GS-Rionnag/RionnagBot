"""Extract exact Marvel Rivals offers from explicit ranks, dates and times."""

import json
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

RANKS = (
    "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Grandmaster",
    "Celestial", "Eternity", "One Above All",
)
RANK_NAMES = {rank.lower(): rank for rank in RANKS}
RANK_NAMES.update(plat="Platinum", dia="Diamond", gm="Grandmaster", cel="Celestial",
                  oa="One Above All", oaa="One Above All")
DIVISIONS = {"1": "I", "2": "II", "3": "III", "I": "I", "II": "II", "III": "III"}
RANK_RE = re.compile(
    r"\b(" + "|".join(RANK_NAMES) + r")(?:[ \t]*(III|II|I|[123]))?\b", re.I
)
CANONICAL_RANKS = (*RANKS, *(f"{rank} {division}" for rank in RANKS[:7]
                              for division in ("I", "II", "III")))
DISCORD_TIME = re.compile(r"<t:(\d{1,12})(?::([tTdDfFR]))?>")
ZONES = {
    "ET": "America/New_York", "EST": "America/New_York", "EDT": "America/New_York",
    "CT": "America/Chicago", "CST": "America/Chicago", "CDT": "America/Chicago",
    "MT": "America/Denver", "MST": "America/Denver", "MDT": "America/Denver",
    "PT": "America/Los_Angeles", "PST": "America/Los_Angeles", "PDT": "America/Los_Angeles",
    "BST": "Europe/London", "CET": "Europe/Paris", "CEST": "Europe/Paris",
    "EET": "Europe/Athens", "EEST": "Europe/Athens", "JST": "Asia/Tokyo",
    "KST": "Asia/Seoul", "AEST": "Australia/Sydney", "AEDT": "Australia/Sydney",
    "ACST": "Australia/Adelaide", "NZST": "Pacific/Auckland", "NZDT": "Pacific/Auckland",
}
ZONE = (
    r"(?:(?:UTC|GMT)\s*[+-]\s*\d{1,2}(?::\d{2})?|[+-]\d{2}:\d{2}|"
    r"[A-Za-z_]+(?:/[A-Za-z_+-]+){1,2}|\b(?:UTC|GMT|" + "|".join(ZONES) + r")\b)"
)
CLOCK = r"\d{1,2}(?::\d{2})?(?:\s*(?:a\.?m\.?|p\.?m\.?)(?![A-Za-z_]))?"
RANGE = r"\s*(?:[-–—]|to|until)\s*"
WALL = re.compile(
    rf"(?<![\w:/+-])(?P<start>{CLOCK})(?:{RANGE}(?P<end>{CLOCK}))?\s*(?P<zone>{ZONE})(?![\w:])",
    re.I,
)
ZONED_RANGE = re.compile(rf"({CLOCK})\s*({ZONE}){RANGE}({CLOCK})\s*\2(?!\w)", re.I)
ZONE_HEADER = re.compile(rf"(?:(?:all times(?: are)?(?: in)?|timezone|tz)\s*[:=]?\s*)?({ZONE})", re.I)
CLOCK_SEPARATOR = r"\s*(?:,|(?:and|or)\b)\s*"
SHARED_ZONE = re.compile(rf"(?<![\w:/+-])((?:{CLOCK}{CLOCK_SEPARATOR})+)({CLOCK})\s*({ZONE})(?!\w)", re.I)
FIXED_EST = re.compile(r"\bEST\s*\(?(?:fixed(?: standard time)?)\)?", re.I)
MONTHS = "January February March April May June July August September October November December".split()
MONTH_RE = "|".join(f"{name}|{name[:3]}" for name in MONTHS)
DAY = re.compile(
    rf"\b(?:today|tonight|tn|tomorrow|tmrw|yesterday|\d{{4}}-\d{{2}}-\d{{2}}|"
    rf"\d{{1,2}}/\d{{1,2}}/\d{{4}}|(?:{MONTH_RE})\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{4}})\b",
    re.I,
)
RIVALS_MISMATCH = re.compile(
    r"\b(?:overwatch(?:\s*2)?|ow2?|masters)\b|\bnot\s+(?:set|ranked).*rivals", re.I
)
CLOSED = re.compile(
    r"\b(?:cancelled|canceled|filled|closed|booked|full|found (?:a |an )?(?:team|scrim|opponent))\b",
    re.I,
)
NEGATED_CLOSED = re.compile(r"\b(?:not|isn't|aren't|once|if|until)\s+(?:yet\s+)?$", re.I)
OFFER_CONTEXT = re.compile(
    r"\b(?:lfs|lf\s+(?:scrim|team|opponent)|scrims?|looking\s+for)\b", re.I
)


@dataclass(frozen=True, order=True)
class Offer:
    rank_minimum: str
    rank_maximum: str
    starts_at: int
    ends_at: int | None = None


def source_text(source):
    lines = [source.content]
    for embed in json.loads(source.embeds):
        lines.extend(embed.get(key, "") for key in ("title", "description"))
        for field in embed.get("fields", []):
            lines.extend(field.get(key, "") for key in ("name", "value"))
    return "\n".join(lines).replace("**", "").replace("__", "").replace("~~", "")


def ranks_in(text):
    ranks = []
    for match in RANK_RE.finditer(text):
        rank = RANK_NAMES[match[1].lower()]
        if match[2]:
            if rank not in RANKS[:7]:
                continue
            rank += " " + DIVISIONS[match[2].upper()]
        ranks.append(rank)
    return list(dict.fromkeys(ranks))


def rank_key(rank):
    tier = rank if rank in RANKS else rank.rsplit(" ", 1)[0]
    return RANKS.index(tier), {"III": 0, "I": 2}.get(rank.rsplit(" ", 1)[-1], 1)


def rank_range(ranks):
    return min(ranks, key=rank_key), max(ranks, key=rank_key)


def closed(text):
    return any(not NEGATED_CLOSED.search(text[:match.start()]) for match in CLOSED.finditer(text))


def read_zone(value):
    key = value.strip().upper()
    if key in ("UTC", "GMT"):
        return UTC
    if offset := re.fullmatch(r"(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::(\d{2}))?", key):
        hours, minutes = int(offset[2]), int(offset[3] or 0)
        if hours <= 23 and minutes <= 59:
            delta = timedelta(hours=hours, minutes=minutes)
            return timezone(-delta if offset[1] == "-" else delta)
        return None
    try:
        return ZoneInfo(ZONES.get(key, value))
    except (ZoneInfoNotFoundError, ValueError):
        return None


def read_day(text, created_at, zone):
    today = datetime.fromtimestamp(created_at, zone).date()
    if text.lower() in {"today", "tonight", "tn", "tomorrow", "tmrw", "yesterday"}:
        offset = {"tomorrow": 1, "tmrw": 1, "yesterday": -1}.get(text.lower(), 0)
        return today + timedelta(days=offset)
    if "-" in text:
        return date.fromisoformat(text)
    if "/" in text:
        first, second, year = map(int, text.split("/"))
        if first <= 12 and second <= 12 and first != second:
            raise ValueError("Ambiguous numeric date")
        month, day = (second, first) if first > 12 else (first, second)
        return date(year, month, day)
    month, day, year = text.replace(",", "").split()
    number = next(i for i, name in enumerate(MONTHS, 1) if name[:3].lower() == month[:3].lower())
    return date(int(year), number, int(re.match(r"\d+", day)[0]))


def read_clock(text, inherited_period=None):
    text = text.lower().replace(".", "").strip()
    match = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)?", text)
    hour = int(match[1])
    period = match[3] or inherited_period
    if period:
        if not 1 <= hour <= 12:
            raise ValueError("Invalid 12-hour clock")
        hour = hour % 12 + 12 * (period == "pm")
    elif match[2] is None and hour <= 12:
        raise ValueError("Ambiguous clock")
    return time(hour, int(match[2] or 0))


def exact_instant(day, clock, zone):
    local = datetime.combine(day, clock)
    # A gap has no UTC representation. A fold has two and needs an explicit offset.
    valid = {
        int(utc.timestamp())
        for fold in (0, 1)
        if (utc := local.replace(tzinfo=zone, fold=fold).astimezone(UTC))
        .astimezone(zone).replace(tzinfo=None) == local
    }
    if len(valid) != 1:
        raise ValueError("Ambiguous or missing wall-clock instant")
    return valid.pop()


def wall_slots(line, inherited_day, inherited_zone, created_at):
    line = FIXED_EST.sub("UTC-05:00", line)
    line = ZONED_RANGE.sub(r"\1-\3 \2", line)
    if inherited_zone and not WALL.search(line):
        line += " " + inherited_zone

    def copy_shared_zone(match):
        clocks = [clock for clock in re.split(CLOCK_SEPARATOR, match[1], flags=re.I) if clock]
        return " and ".join(f"{clock} {match[3]}" for clock in (*clocks, match[2]))

    line = SHARED_ZONE.sub(copy_shared_zone, line)
    dates = list(DAY.finditer(line))
    slots = []
    for match in WALL.finditer(line):
        before = [day[0] for day in dates if day.end() <= match.start()]
        day_text = before[-1] if before else dates[0][0] if len(dates) == 1 else inherited_day
        if day_text is None or (zone := read_zone(match["zone"])) is None:
            continue
        try:
            day = read_day(day_text, created_at, zone)
            end_text = match["end"]
            shared_period = re.search(r"([ap])\.?m\.?\s*$", end_text, re.I) if end_text else None
            inherited_period = shared_period[1].lower() + "m" if shared_period else None
            start_clock = read_clock(match["start"], inherited_period)
            start = exact_instant(day, start_clock, zone)
            end = None
            if end_text:
                end_clock = read_clock(end_text)
                if end_clock <= start_clock:
                    # Infer the next day only from an unambiguous overnight range.
                    if start_clock.hour < 18 or end_clock.hour >= 6:
                        continue
                    day += timedelta(days=1)
                end = exact_instant(day, end_clock, zone)
            slots.append((start, end))
        except (ValueError, OverflowError, OSError):
            continue
    return slots


def discord_slots(line):
    # A second Discord representation of an instant (e.g. absolute plus relative) is redundant.
    line = re.sub(r"(<t:(\d+)(?::[tTdDfFR])?>)\s*\(<t:\2(?::[tTdDfFR])?>\)", r"\1", line)
    matches = [match for match in DISCORD_TIME.finditer(line) if match[2] not in {"d", "D"}]
    slots = []
    while matches:
        first = matches.pop(0)
        start = int(first[1])
        end = None
        if matches and re.fullmatch(rf"{RANGE}", line[first.end():matches[0].start()], re.I):
            end = int(matches.pop(0)[1])
            if end <= start:
                continue
        slots.append((start, end))
    return slots


def evidence(source, now):
    """Return line-local rank and time evidence, without supplying missing dates or zones."""
    lines = [line.strip() for line in source_text(source).splitlines() if line.strip()]
    if not lines or any(closed(line) and not (DAY.search(line) or DISCORD_TIME.search(line))
                        for line in lines):
        return []
    shared_ranks = []
    inherited_day = None
    inherited_zone = None
    pieces = []
    for line in lines:
        if RIVALS_MISMATCH.search(line):
            # A mixed-game message is ambiguous if the other game is in a header.
            if not WALL.search(line) and not DISCORD_TIME.search(line):
                return []
            continue
        if closed(line):
            continue
        if zone := ZONE_HEADER.fullmatch(line):
            inherited_zone = zone[1]
            continue
        dates = list(DAY.finditer(line))
        ranks = ranks_in(line)
        if ranks:
            shared_ranks = ranks
        if dates:
            inherited_day = dates[-1][0]
        slots = discord_slots(line) or wall_slots(line, inherited_day, inherited_zone, source.created_at)
        pieces.append((line, ranks, shared_ranks, [slot for slot in slots if slot[0] > now]))
    return pieces


def parse(source, now):
    """Use the fast path when rank and start associations are clear on each line."""
    pieces = evidence(source, now)
    if not any(OFFER_CONTEXT.search(line) for line, *_ in pieces):
        return []
    all_ranks = list(dict.fromkeys(rank for _, ranks, _, _ in pieces for rank in ranks))
    offers = set()
    for line, ranks, inherited, slots in pieces:
        if not slots:
            continue
        if len(ranks) > 2 or "?" in line:
            return []
        if len(ranks) == 2 and len(slots) > 1:
            endpoints = list(RANK_RE.finditer(line))
            if len(endpoints) != 2 or not re.fullmatch(
                r"\s*(?:[-–—/]|to|through)\s*", line[endpoints[0].end():endpoints[1].start()], re.I
            ):
                return []
        ranks = ranks or inherited or all_ranks
        if not 1 <= len(ranks) <= 2:
            return []
        minimum, maximum = rank_range(ranks)
        offers.update(Offer(minimum, maximum, start, end) for start, end in slots)
    return sorted(
        offers, key=lambda offer: (offer.starts_at, offer.ends_at or 0, rank_key(offer.rank_minimum))
    )

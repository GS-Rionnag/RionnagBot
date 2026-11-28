"""Record what the Python uwu lock produced, for the TypeScript port to match.

Run from the repository root:
    uv run --no-project --python 3.13 --with uwuify==1.3.1 python app/tests/fixtures/generate-uwu.py

Smileys are random in the library, so the choice is replaced by a counter that restarts for
every input.
"""

import importlib.util
import itertools
import json
import random
from pathlib import Path

import uwuify.core

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = Path(__file__).with_name("uwu.json")

TEXTS = [
    "", "a", "u", "er", "her", "ever", "hello everyone", "Hello World!",
    "You are great. Really? Yes!", "water better never ever longer", "BIGGER Teacher Her errrr",
    "ruler error mirror terror", "UUU uuu Uranus", "double  space   here", " leading", "trailing ",
    "   ", "tabs\there\nnew lines\r\nand", "no break em　space separator",
    "file\x1cseparator\x85next", "﻿byte order mark", "line.\nnext!", "wait... what?! no!!",
    "one two three four five six seven eight nine ten eleven twelve thirteen",
    "über Müller später hunter", "naïve café résumé", "caféer éver",
    "\U0001f600er \U0001f600 smile!", "\U0001d4d7ello \U0001d54cnder", "日本語er。 Ωmegaer",
    "İstanbul ſer Keeper", "numbers 123er 4er 42er", "under_score_er word-er x​er",
    "https://example.com/hello later", "<@123456789012345678> hello <#987654321098765432>",
    ":emoji: <:custom:123456789012345678> ```code block```", "**bold** _under_ ||spoiler||",
    "Is this real? Absolutely. Look!", "a. b? c! d", "ALL CAPS SHOUTING, RIGHT?",
]

URLS = [
    "", "   ", "hello", "https://example.com/hello?x=1&y=2", "  http://example.com  ",
    "<https://example.com>", "www.example.com/path", "https://example.com\nhttps://example.org",
    "HTTPS://EXAMPLE.COM", "WWW.Example.com", "hello https://example.com",
    "https://example.com hello", "ftp://example.com", "example.com", "<www.example.com>",
    "<<https://example.com>>", "<https://example.com", "https://a.com,https://b.com",
    "http://", "www.", "www.x", "https://:80", "https://@", "https://@:/", "https://user@host",
    "https://user:@host:9/x", "https://[::1]/", "https://[::1]:80", "https://[::1", "https://]/",
    "https://[abc]/", "https://[v1.fe]/", "http://?q=1", "http://#x", "http:///path", "www.?x",
    "https://a.com https://b.com", "<https://a.com> <https://b.com>", "https://a<b.com",
    "https://exa mple.com", "https://a:b:c/", "http://[::1]x", "http://x[::1]",
    "www.[::1]", "https://例え.jp/パス",
]


def load_text_module():
    path = ROOT / "rionnag" / "servers" / "third_eye" / "text.py"
    spec = importlib.util.spec_from_file_location("third_eye_text", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    text = load_text_module()
    transforms = []
    for value in TEXTS:
        counter = itertools.count()
        random.choice = lambda options: options[next(counter) % len(options)]
        transforms.append([value, text.transform(value)])
    data = {
        "smileys": uwuify.core.SMILEYS,
        "transform": transforms,
        "onlyUrls": [[value, text.only_urls(value)] for value in URLS],
    }
    OUTPUT.write_text(json.dumps(data, ensure_ascii=True, indent="\t") + "\n",
                      encoding="ascii", newline="\n")


if __name__ == "__main__":
    main()

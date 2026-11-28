import json
import unittest
from datetime import datetime

from sidecar.offers import Offer, parse
from sidecar.store import Source


def utc(text):
    return int(datetime.fromisoformat(text).timestamp())


def source(content, created="2027-07-05T15:00:00Z", embeds="[]"):
    return Source("101", "12", "20", "30", utc(created), content, embeds, "source", 1)


class OfferTest(unittest.TestCase):
    def test_ranks_and_discord_timestamp_ranges(self):
        first = utc("2027-07-06T00:00:00Z")
        end = first + 3600
        post = source(f"LFS GM I - Dia 3 <t:{first}:t> (<t:{first}:F>) to <t:{end}:t>")
        self.assertEqual(parse(post, post.created_at), [Offer("Diamond III", "Grandmaster I", first, end)])

    def test_eastern_clocks_dst_and_explicit_offset(self):
        for text, created, expected in (
            ("today 8pm EST", "2027-07-05T15:00:00Z", "2027-07-06T00:00:00Z"),
            ("TN 8pm EST", "2027-01-05T15:00:00Z", "2027-01-06T01:00:00Z"),
            ("today 20:00 UTC-5", "2027-07-05T15:00:00Z", "2027-07-06T01:00:00Z"),
            ("today 8pm EST (fixed standard time)", "2027-07-05T15:00:00Z", "2027-07-06T01:00:00Z"),
            ("tonight 20:00 America/New_York", "2027-07-05T15:00:00Z", "2027-07-06T00:00:00Z"),
            ("July 7, 2027 8pm ET", "2027-07-05T15:00:00Z", "2027-07-08T00:00:00Z"),
            ("tomorrow 1am ET", "2027-07-06T02:00:00Z", "2027-07-06T05:00:00Z"),
        ):
            with self.subTest(text=text):
                post = source(f"LFS Cel {text}", created)
                self.assertEqual(
                    parse(post, post.created_at), [Offer("Celestial", "Celestial", utc(expected))]
                )

    def test_multiple_dates_from_embed_and_overnight_range(self):
        embeds = json.dumps([{"title": "Rivals scrims", "description": "today 11pm-1am ET\ntomorrow 8pm ET"}])
        post = source("LFS Plat-Dia", embeds=embeds)
        self.assertEqual(parse(post, post.created_at), [
            Offer("Platinum", "Diamond", utc("2027-07-06T03:00:00Z"), utc("2027-07-06T05:00:00Z")),
            Offer("Platinum", "Diamond", utc("2027-07-07T00:00:00Z")),
        ])

    def test_range_with_repeated_zone_and_zone_on_its_own_line(self):
        post = source("LFS GM today 8pm ET - 10pm ET")
        start = utc("2027-07-06T00:00:00Z")
        expected = [Offer("Grandmaster", "Grandmaster", start, start + 7200)]
        self.assertEqual(parse(post, post.created_at), expected)
        post = source("LFS GM\nAll times in ET\nToday 8pm-10pm")
        self.assertEqual(parse(post, post.created_at), expected)

    def test_date_display_is_not_a_second_slot(self):
        start = utc("2027-07-06T00:00:00Z")
        post = source(f"LFS GM on <t:{start - 7200}:D> at <t:{start}:t>")
        self.assertEqual(parse(post, post.created_at), [Offer("Grandmaster", "Grandmaster", start)])

    def test_two_starts_can_share_one_explicit_zone(self):
        post = source("LFS GM-Cel today 7pm or 8pm ET")
        self.assertEqual(parse(post, post.created_at), [
            Offer("Grandmaster", "Celestial", utc("2027-07-05T23:00:00Z")),
            Offer("Grandmaster", "Celestial", utc("2027-07-06T00:00:00Z")),
        ])

    def test_negative_and_ambiguous_cases(self):
        for text in ("LFS Diamond today 8pm", "LFS Diamond 8pm ET", "LFS Masters today 8pm ET",
                     "Overwatch ranks Diamond today 8pm ET", "LFS Diamond today 8pm ET — filled",
                     "cancelled: LFS Diamond today 8pm ET", "LFS Diamond yesterday 8pm ET",
                     "LFS Diamond 2027-03-14 2:30am ET", "LFS Diamond 2027-11-07 1:30am ET",
                     "LFS Diamond 07/08/2027 2:30am UTC"):
            with self.subTest(text=text):
                post = source(text, "2027-01-01T15:00:00Z")
                self.assertFalse(parse(post, post.created_at))

"""Pictures in analysis articles (features/images.py) and what they leave out of the text. No database:
  python -m unittest discover tests
"""
import unittest

from features import images, theses

A, B = "a" * 32, "b" * 32
BODY = f"![Sales by year](/api/images/{A})\n\n## Why\n\nIt **grows** [fast](https://example.com).\n\n![](/api/images/{B})\n\n![again](/api/images/{A})"


class Pictures(unittest.TestCase):
    def test_type_comes_from_the_bytes(self):
        self.assertEqual(images.sniff(b"\xff\xd8\xff\xe0rest"), "image/jpeg")
        self.assertEqual(images.sniff(b"\x89PNG\r\n\x1a\nrest"), "image/png")
        self.assertEqual(images.sniff(b"RIFF\x00\x00\x00\x00WEBPVP8 "), "image/webp")
        for bad in (b"", b"<svg onload=x>", b"<html>", b"GIF89a", b"RIFF\x00\x00\x00\x00WAVE"):
            self.assertIsNone(images.sniff(bad))

    def test_ids_in_order_without_repeats(self):
        self.assertEqual(images.ids_in(BODY), [A, B])
        self.assertEqual(images.ids_in("![x](https://example.com/a.png) ![x](/api/images/short)"), [])
        self.assertEqual(images.ids_in(None), [])

    def test_text_leaves_pictures_out(self):
        self.assertEqual(theses._plain_text(BODY), "Why It grows fast.")
        self.assertEqual(theses.reading_minutes(f"![one two three](/api/images/{A})"), 1)

    def test_pictures_do_not_count_as_writing(self):
        art = {"title": "T", "summary": [], "body": f"![](/api/images/{A})\n\n" * 5 + "Too short."}
        with self.assertRaisesRegex(Exception, "you have 10"):
            theses._article(art)
        self.assertEqual(theses._article({**art, "body": BODY + "x" * 200})["title"], "T")


if __name__ == "__main__":
    unittest.main()

"""Extract only the 20 products pictured in the supplied screenshots.

Run: python3 scripts/scrape-justoriginal.py [--source-json /path/to/products.json]
Raw source records are retained; original image downloads go in ignored tmp/.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "imports"
IMAGE_DIR = ROOT / "tmp/justoriginal-originals"
BASE = "https://justoriginal.shop"

# Colors are explicit: never import other products from the supplier's catalog.
GROUPS = [
    ("Emporio Armani French terry jersey sweatshirt with embroidered signature logo", ["Navy Blue", "Grey"], "Emporio Armani", "Sweatshirt"),
    ("Armani Exchange sweatshirt in bonded stretch cotton", ["Navy Blue", "Creem White", "Brown"], "Armani Exchange", "Sweatshirt"),
    ("Emporio Armani Men's Logo Crewneck Sweatshirt", ["Black", "Navy Blue", "White"], "Emporio Armani", "Sweatshirt"),
    ("Tommy Hilfiger Flag Logo Brushed-Back Raglan Sweatshirt", ["Off White", "Brown", "Charcoal Grey"], "Tommy Hilfiger", "Sweatshirt"),
    ("Armani Exchange Printed Fleece Hoodie", ["Mehroon"], "Armani Exchange", "Hoodie"),
    ("Ralph Lauren Suede Jacket", ["White", "Black", "Camel Brown", "Olive Green"], "Ralph Lauren", "Jacket"),
    ("Ralph Lauren Versity Jacket", ["Cream White", "Green"], "Ralph Lauren", "Jacket"),
    ("Lacoste Men`s zip-Up Harrington Jacket", ["Beige", "Olive Green"], "Lacoste", "Jacket"),
]

# Preserve existing storefront URLs when the same article has a shorter name.
EXISTING_ALIASES = {
    "Armani Exchange Printed Fleece Hoodie Mehroon": "armani-exchange-printed-fleece-hoodie-maroon",
    "Lacoste Men`s zip-Up Harrington Jacket Beige": "lacoste-harrington-jacket-beige",
    "Lacoste Men`s zip-Up Harrington Jacket Olive Green": "lacoste-harrington-jacket-olive",
}


class DescriptionParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in ("p", "div", "br", "ul", "ol", "h2", "h3", "h4"):
            self.parts.append("\n")
        if tag == "li":
            self.parts.append("\n• ")

    def handle_endtag(self, tag):
        if tag in ("p", "li", "div", "h2", "h3", "h4"):
            self.parts.append("\n")

    def handle_data(self, data):
        self.parts.append(data)

    def text(self):
        # Remove HTML, retaining every paragraph and feature's text.
        text = re.sub(r"•\s*\n\s*", "• ", "".join(self.parts))
        return "\n".join(line.strip() for line in text.splitlines() if line.strip())


def fetch(url):
    for attempt in range(4):
        try:
            req = Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "*/*"})
            with urlopen(req, timeout=45) as response:
                return response.read()
        except HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
            time.sleep(min(int(error.headers.get("Retry-After", 3)), 10))
        except (TimeoutError, OSError):
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--source-json", type=Path)
    opts = args.parse_args()
    data = json.loads(opts.source_json.read_bytes() if opts.source_json else fetch(f"{BASE}/products.json?limit=250&page=1"))
    by_name = {p["title"]: p for p in data["products"]}
    records, products, downloads = [], [], []
    for base_name, colors, brand, subcategory in GROUPS:
        for color in colors:
            name = f"{base_name} {color}"
            if name not in by_name:
                raise ValueError(f"Screenshot product missing from source: {name}")
            source = by_name[name]
            records.append(source)
            parser = DescriptionParser()
            parser.feed(source["body_html"])
            size_option = next(o for o in source["options"] if o["name"].lower() == "size")
            price_values = {v["price"] for v in source["variants"]}
            if len(price_values) != 1:
                raise ValueError(f"Per-size pricing needs manual mapping: {name}")
            images = []
            for image in sorted(source["images"], key=lambda i: i["position"]):
                suffix = Path(image["src"].split("?")[0]).suffix.lower()
                path = IMAGE_DIR / str(source["id"]) / f'{image["id"]}{suffix}'
                images.append({"source_url": image["src"], "source_id": str(image["id"]), "local_path": str(path.relative_to(ROOT)), "width": image["width"], "height": image["height"]})
                downloads.append((image["src"], path))
            variants = [{"size": v[f'option{size_option["position"]}'], "color": color, "stock": 1 if v["available"] else 0, "source_available": v["available"], "source_variant_id": str(v["id"]), "sku": v["sku"]} for v in source["variants"]]
            compare = source["variants"][0]["compare_at_price"]
            products.append({"source_id": str(source["id"]), "source_url": f'{BASE}/products/{source["handle"]}', "name": name, "slug": source["handle"], "existing_slug": EXISTING_ALIASES.get(name), "price": float(next(iter(price_values))), "compare_at_price": float(compare) if compare else None, "currency": "PKR", "category_id": "men", "subcategory": subcategory, "brand": brand, "color": color, "description": parser.text(), "variants": variants, "images": images})
    assert len(products) == 20
    DEST.mkdir(exist_ok=True)
    (DEST / "justoriginal-source-products.json").write_text(json.dumps({"source": BASE, "products": records}, indent=2, ensure_ascii=False) + "\n")
    manifest = {"source": BASE, "scope": "20 unique products visible in the user supplied screenshots, including the two partially visible Lacoste jackets", "inventory_policy": "User requested stock 1 for each source-available size; 0 for unavailable sizes. Source does not disclose inventory quantities.", "products": products}
    (DEST / "justoriginal-screenshot-products.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")

    def download(item):
        url, path = item
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists() or path.stat().st_size == 0:
            content = fetch(url)
            if len(content) < 512:
                raise ValueError(f"Invalid image response: {url}")
            path.write_bytes(content)
        return path.stat().st_size

    with ThreadPoolExecutor(max_workers=4) as executor:
        sizes = list(executor.map(download, downloads))
    print(f"Extracted {len(products)} products, {len(downloads)} original images ({sum(sizes):,} bytes), and {sum(len(p['variants']) for p in products)} size variants.", flush=True)


if __name__ == "__main__":
    main()

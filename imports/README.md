# Just Original screenshot import

The supplied screenshots contain 20 unique articles, including the two partially visible Lacoste Harrington jackets. The import includes 11 sweatshirts, 1 hoodie and 8 jackets, all under Men. Existing style pages automatically show them under `/sweatshirts-and-hoodies` and `/jackets`.

- `justoriginal-source-products.json` preserves the complete public source records: original HTML descriptions, original image URLs, source IDs, SKUs, options, availability and tags.
- `justoriginal-screenshot-products.json` maps those records to this store's categories, brands, descriptions, galleries and inventory.
- `justoriginal-import-report.json` records the completed import and storefront slugs. Seventeen products were created; three matching existing products were updated while preserving their IDs and URLs.

All 80 source gallery images were downloaded into ignored `tmp/justoriginal-originals/`, encoded as WebP without resizing or cropping, and uploaded into this store's `product-images/imports/justoriginal/` storage namespace. Product records use the store's image URLs. Every source image is retained in gallery order.

The user explicitly requested **stock 1 for each source-available size**. Unavailable sizes have stock 0. Public source availability does not expose actual inventory quantities. All 117 source size variants are retained; inventory can be edited in admin.

To extract the same selection again:

```sh
python3 scripts/scrape-justoriginal.py
```

To use the saved source snapshot instead of requesting the catalog again:

```sh
python3 scripts/scrape-justoriginal.py --source-json imports/justoriginal-source-products.json
```

Preview an import without changing storage or the database:

```sh
node scripts/import-justoriginal.mjs
```

Apply the manifest using the existing `.env.local` Supabase credentials:

```sh
node scripts/import-justoriginal.mjs --apply
```

Applying the manifest resets these articles' stock to its recorded values. The importer validates every local image, uploads and verifies every public storage URL, writes product rows in one statement, and reads them back to verify prices, descriptions, images, variants and categories. It checks that unrelated products are unchanged. Re-running matches existing products rather than creating duplicates and reuses existing content-addressed images. Before each applied run, a complete catalog snapshot and the proposed imported rows are saved under ignored `tmp/justoriginal-backups/`.

The catalog's existing cache expires after five minutes. No additional categories, API routes or storefront integrations are required.

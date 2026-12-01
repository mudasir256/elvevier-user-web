// Preview: node scripts/import-justoriginal.mjs
// Import:  node scripts/import-justoriginal.mjs --apply
// Original source data and SKU/availability evidence live in imports/.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
nextEnv.loadEnvConfig(root);
assert(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY, "Supabase environment variables are required.");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const manifest = JSON.parse(await readFile(path.join(root, "imports/justoriginal-screenshot-products.json"), "utf8"));
assert.equal(manifest.products.length, 20);
const apply = process.argv.includes("--apply");
const bucket = db.storage.from("product-images");

async function checked(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

const existing = await checked(db.from("products").select("*"));
const plan = manifest.products.map((product) => {
  const matches = existing.filter((row) => row.slug === product.slug || row.slug === product.existing_slug || row.name.toLowerCase() === product.name.toLowerCase());
  assert(matches.length <= 1, `Ambiguous existing article: ${product.name}`);
  assert(product.description && product.images.length && product.images.length <= 8 && product.variants.length);
  assert(product.category_id === "men" && ["Sweatshirt", "Hoodie", "Jacket"].includes(product.subcategory));
  assert(Number.isFinite(product.price) && product.price > 0);
  for (const variant of product.variants) {
    assert(variant.size && variant.color);
    assert.equal(variant.stock, variant.source_available ? 1 : 0);
  }
  return { product, previous: matches[0], id: matches[0]?.id ?? randomUUID(), slug: matches[0]?.slug ?? product.slug };
});
assert.equal(new Set(plan.map((p) => p.id)).size, plan.length);
assert.equal(new Set(plan.map((p) => p.slug)).size, plan.length);
const images = manifest.products.flatMap((p) => p.images);
for (const image of images) {
  const metadata = await sharp(await readFile(path.join(root, image.local_path))).metadata();
  assert(metadata.width > 100 && metadata.height > 100, `Invalid source image: ${image.local_path}`);
}
console.log(JSON.stringify({ mode: apply ? "apply" : "preview", create: plan.filter((p) => !p.previous).length, update: plan.filter((p) => p.previous).length, images: images.length, variants: manifest.products.reduce((sum, p) => sum + p.variants.length, 0), categories: manifest.products.reduce((acc, p) => ({ ...acc, [p.subcategory]: (acc[p.subcategory] ?? 0) + 1 }), {}) }, null, 2));
if (!apply) process.exit(0);

const run = new Date().toISOString().replaceAll(":", "-");
const backupDir = path.join(root, "tmp/justoriginal-backups", run);
await mkdir(backupDir, { recursive: true });
await writeFile(path.join(backupDir, "products-before.json"), JSON.stringify(existing, null, 2));

// Upload every gallery before changing any catalog row. Deterministic content
// hashes let re-runs reuse images without replacing cached objects.
let uploadBytes = 0;
const urls = new Map();
async function uploadImage(product, image) {
  const input = await readFile(path.join(root, image.local_path));
  const content = await sharp(input).rotate().webp({ quality: 90, effort: 5 }).toBuffer();
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 16);
  const objectPath = `imports/justoriginal/${product.source_id}/${image.source_id}-${hash}.webp`;
  const { error } = await bucket.upload(objectPath, content, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
  if (error && !/already exists|duplicate/i.test(error.message)) throw error;
  const url = bucket.getPublicUrl(objectPath).data.publicUrl;
  const check = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(30000) });
  assert(check.ok && check.headers.get("content-type")?.includes("image/"), `Uploaded image unavailable: ${objectPath}`);
  urls.set(image.source_id, url);
  uploadBytes += content.length;
}
const jobs = manifest.products.flatMap((product) => product.images.map((image) => ({ product, image })));
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < jobs.length) {
    const job = jobs[next++];
    await uploadImage(job.product, job.image);
  }
}));

const now = new Date().toISOString();
const rows = plan.map(({ product: p, previous, id, slug }) => {
  const gallery = p.images.map((image) => urls.get(image.source_id));
  assert(gallery.every(Boolean));
  return {
    id, slug, name: p.name, price: p.price, compare_at_price: p.compare_at_price,
    sale_percent: 0, category_id: p.category_id, subcategory: p.subcategory,
    brand: p.brand, color: p.color,
    variants: p.variants.map(({ size, color, stock }) => ({ size, color, stock })),
    image: gallery[0], images: gallery, color_images: [{ color: p.color, images: gallery }],
    description: p.description, active: true, featured: previous?.featured ?? false,
    is_new: previous?.is_new ?? false, created_at: previous?.created_at ?? now, updated_at: now,
  };
});
await writeFile(path.join(backupDir, "products-import.json"), JSON.stringify(rows, null, 2));
// One database statement: no partial product imports if validation fails.
await checked(db.from("products").upsert(rows, { onConflict: "id" }));
const brands = [...new Set(rows.map((p) => p.brand))].map((name) => ({ name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") }));
await checked(db.from("brands").upsert(brands, { onConflict: "slug", ignoreDuplicates: true }));

const saved = await checked(db.from("products").select("*").in("id", rows.map((p) => p.id)));
assert.equal(saved.length, rows.length);
for (const wanted of rows) {
  const actual = saved.find((p) => p.id === wanted.id);
  for (const key of ["name", "slug", "category_id", "subcategory", "brand", "color", "description", "image", "active"]) assert.equal(actual[key], wanted[key]);
  assert.equal(Number(actual.price), wanted.price);
  assert.deepEqual(actual.images, wanted.images);
  assert.deepEqual(actual.variants, wanted.variants);
  assert.deepEqual(actual.color_images, wanted.color_images);
}
// Ensure the import left every unrelated product intact.
const untouched = existing.filter((p) => !rows.some((row) => row.id === p.id));
const after = await checked(db.from("products").select("*"));
for (const before of untouched) assert.deepEqual(after.find((p) => p.id === before.id), before);
const report = {
  imported_at: now, source: manifest.source, inventory_policy: manifest.inventory_policy,
  created: plan.filter((p) => !p.previous).length, updated: plan.filter((p) => p.previous).length,
  products_verified: saved.length, images_verified: jobs.length, image_bytes: uploadBytes,
  unrelated_products_preserved: untouched.length,
  products: rows.map((p) => ({ id: p.id, name: p.name, slug: p.slug, price: p.price, category_id: p.category_id, subcategory: p.subcategory, images: p.images.length, available_sizes: p.variants.filter((v) => v.stock).map((v) => v.size) })),
};
await writeFile(path.join(root, "imports/justoriginal-import-report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`Verified ${saved.length} imported products and ${jobs.length} stored images; ${untouched.length} unrelated products unchanged.`);
console.log("The existing catalog cache refreshes within five minutes.");

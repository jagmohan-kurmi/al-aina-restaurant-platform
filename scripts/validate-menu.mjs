import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const menuPath = new URL("../data/menu-reference.json", import.meta.url);
const menu = JSON.parse(await readFile(menuPath, "utf8"));
const reviewPage = await readFile(new URL("../apps/web/public/menu-review.html", import.meta.url), "utf8");
const items = menu.categories.flatMap((category) =>
  category.items.map((item) => ({ ...item, categoryId: category.id }))
);

assert.equal(menu.publicationApproved, false, "Draft menu must remain unpublished.");
assert.equal(menu.categories.length, 7, "Expected the seven supplied menu categories.");
assert.equal(items.length, 37, "Expected the 37 supplied menu rows.");
assert.equal(menu.summary.itemCount, items.length, "Summary item count must match rows.");
assert.equal(menu.summary.fullyVerifiedCount, 0, "No rows are image-verified yet.");
assert.equal(new Set(menu.categories.map((category) => category.id)).size, 7, "Category IDs must be unique.");
assert.equal(new Set(items.map((item) => item.sku)).size, items.length, "Provisional item SKUs must be unique.");
assert.ok(items.every((item) => item.englishName.trim().length > 0), "Every row needs its source English name.");
assert.ok(items.every((item) => item.hindiName === null), "Unprovided Hindi names must remain unknown.");
assert.ok(items.every((item) => item.listedPricesINR.length > 0 && item.listedPricesINR.every((price) => Number.isInteger(price) && price > 0)), "All listed prices must be positive integer rupees.");
assert.ok(items.every((item) => item.listedPricesINR.length !== 2 || !("portionLabel" in item)), "Dual prices must not acquire invented portion labels.");

const unresolved = items.filter((item) => item.requiresClarification);
assert.equal(unresolved.length, 1, "Exactly one supplied item is explicitly unresolved.");
assert.equal(unresolved[0].categoryId, "cat-04", "Unresolved egg entry must remain in Egg Specials.");
assert.equal(unresolved[0].englishName, "Egg (Exact dish to confirm)", "Preserve the exact source note for client review.");

const inlineScripts = [...reviewPage.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
assert.equal(inlineScripts.length, 1, "Review page should have one application script.");
assert.doesNotThrow(() => new Function(inlineScripts[0]), "Review page script must parse.");
assert.match(reviewPage, /<main\b/, "Review page must expose a main landmark.");
assert.match(reviewPage, /aria-label="Menu categories"/, "Category controls must be labelled.");
assert.match(reviewPage, /prefers-reduced-motion/, "Review page must respect reduced motion.");

console.log(`Menu review validation passed: ${items.length} items, ${menu.categories.length} categories, ${unresolved.length} flagged clarification; page script and accessibility markers parse.`);

import { HttpError } from "./security.mjs";
import { writeAudit } from "./common.mjs";

export const CONTENT_PAGE_SLUGS = Object.freeze([
  "story", "offers", "gallery", "catering", "contact", "privacy", "terms",
  "refund-policy", "delivery-policy", "faq"
]);

function plainText(value, field, limit, allowEmpty = false) {
  if (typeof value !== "string") throw new HttpError(400, "INVALID_CONTENT", `${field} must be text.`, [field]);
  const text = value.trim();
  if ((!allowEmpty && !text) || text.length > limit) {
    throw new HttpError(400, "INVALID_CONTENT", `${field} must be ${allowEmpty ? `at most ${limit}` : `1–${limit}`} characters.`, [field]);
  }
  return text;
}

function normalizeSections(value) {
  if (!Array.isArray(value) || value.length > 10) throw new HttpError(400, "INVALID_CONTENT_SECTIONS", "Use up to 10 content sections.", ["sections"]);
  return value.map((section, index) => {
    if (!section || typeof section !== "object" || Array.isArray(section)) throw new HttpError(400, "INVALID_CONTENT_SECTIONS", "Each section needs a heading and text.", ["sections"]);
    return {
      heading: plainText(section.heading, `sections.${index}.heading`, 120),
      body: plainText(section.body, `sections.${index}.body`, 2000)
    };
  });
}

function normalizeGallery(value) {
  if (!Array.isArray(value) || value.length > 12) throw new HttpError(400, "INVALID_CONTENT_GALLERY", "Use up to 12 approved gallery images.", ["gallery"]);
  return value.map((image, index) => {
    if (!image || typeof image !== "object" || Array.isArray(image)) throw new HttpError(400, "INVALID_CONTENT_GALLERY", "Each image needs a source, description and rights confirmation.", ["gallery"]);
    const src = plainText(image.src, `gallery.${index}.src`, 500);
    const safeLocal = src === "/assets/app-icon.svg" || /^\/assets\/gallery\/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(src);
    let safeRemote = false;
    if (!safeLocal) {
      try {
        const parsed = new URL(src);
        safeRemote = parsed.protocol === "https:" && parsed.username === "" && parsed.password === "";
      } catch { /* invalid URL */ }
    }
    if (!safeLocal && !safeRemote) throw new HttpError(400, "INVALID_CONTENT_GALLERY", "Images must use an approved HTTPS URL or a site asset path.", ["gallery"]);
    if (image.rightsConfirmed !== true) throw new HttpError(400, "IMAGE_RIGHTS_REQUIRED", "Confirm permission to use each image before saving it.", [`gallery.${index}.rightsConfirmed`]);
    return {
      src,
      alt: plainText(image.alt, `gallery.${index}.alt`, 180),
      caption: plainText(image.caption ?? "", `gallery.${index}.caption`, 180, true),
      rightsConfirmed: true
    };
  });
}

function pageForStaff(row) {
  return {
    slug: row.slug, title: row.title, eyebrow: row.eyebrow, summary: row.summary,
    metaDescription: row.meta_description, sections: row.sections || [], gallery: row.gallery || [],
    status: row.status, ownerReviewed: row.owner_reviewed, version: row.version,
    updatedAt: row.updated_at, publishedAt: row.published_at
  };
}

export async function listContentPages(database) {
  const result = await database.query(
    `SELECT slug, title, eyebrow, summary, meta_description, sections, gallery, status,
            owner_reviewed, version, updated_at, published_at
       FROM public_content_pages ORDER BY slug`
  );
  return result.rows.map(pageForStaff);
}

export async function getPublicContentPage(database, slug) {
  if (!CONTENT_PAGE_SLUGS.includes(slug)) throw new HttpError(404, "CONTENT_PAGE_NOT_FOUND", "This page is not available.");
  const result = await database.query(
    `SELECT slug, title, eyebrow, summary, meta_description, sections, gallery
       FROM public_content_pages
      WHERE slug = $1 AND status = 'PUBLISHED' AND owner_reviewed = TRUE`, [slug]
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(404, "CONTENT_PAGE_NOT_FOUND", "This page is not available.");
  return {
    slug: row.slug, title: row.title, eyebrow: row.eyebrow, summary: row.summary,
    metaDescription: row.meta_description, sections: row.sections || [], gallery: row.gallery || []
  };
}

export async function saveContentPage(database, user, slug, input, requestId = null) {
  if (!CONTENT_PAGE_SLUGS.includes(slug)) throw new HttpError(404, "CONTENT_PAGE_NOT_FOUND", "This page is not available.");
  if (!input || !Number.isSafeInteger(input.version) || input.version < 0) throw new HttpError(400, "CONTENT_VERSION_REQUIRED", "Refresh this page and try again.", ["version"]);
  const roleCanReview = ["OWNER", "ADMIN"].includes(user.role);
  if (input.ownerReviewed === true && !roleCanReview) throw new HttpError(403, "CONTENT_OWNER_REVIEW_REQUIRED", "Only an owner or administrator can approve public content.");
  const status = input.status === "PUBLISHED" ? "PUBLISHED" : input.status === "DRAFT" ? "DRAFT" : null;
  if (!status) throw new HttpError(400, "INVALID_CONTENT_STATUS", "Choose draft or published status.", ["status"]);
  if (status === "PUBLISHED" && !roleCanReview) throw new HttpError(403, "CONTENT_PUBLISH_DENIED", "Only an owner or administrator can publish public pages.");
  const values = {
    title: plainText(input.title, "title", 120),
    eyebrow: plainText(input.eyebrow ?? "", "eyebrow", 80, true),
    summary: plainText(input.summary ?? "", "summary", 500, true),
    metaDescription: plainText(input.metaDescription ?? "", "metaDescription", 180, true),
    sections: normalizeSections(input.sections ?? []),
    gallery: normalizeGallery(input.gallery ?? []),
    status,
    ownerReviewed: roleCanReview && input.ownerReviewed === true
  };
  if (status === "PUBLISHED" && (!values.ownerReviewed || !values.summary || !values.metaDescription)) {
    throw new HttpError(409, "CONTENT_REVIEW_INCOMPLETE", "Add a summary and search description, review the page as owner, then publish it.");
  }

  return database.transaction(async (tx) => {
    const currentResult = await tx.query("SELECT version, status FROM public_content_pages WHERE slug = $1 FOR UPDATE", [slug]);
    const current = currentResult.rows[0];
    if (!current || Number(current.version) !== input.version) throw new HttpError(409, "CONTENT_VERSION_CONFLICT", "This page changed since you opened it. Reload it before saving.");
    if (current.status === "PUBLISHED" && !roleCanReview) throw new HttpError(403, "CONTENT_PUBLISHED_READ_ONLY", "Published pages can only be changed by an owner or administrator.");
    const nextVersion = input.version + 1;
    const nowPublished = status === "PUBLISHED";
    const result = await tx.query(
      `UPDATE public_content_pages
          SET title = $2, eyebrow = $3, summary = $4, meta_description = $5,
              sections = $6::JSONB, gallery = $7::JSONB, status = $8,
              owner_reviewed = $9, version = $10,
              reviewed_by_user_id = CASE WHEN $9 THEN $11 ELSE NULL END,
              updated_by_user_id = $11, updated_at = NOW(),
              published_at = CASE WHEN $12 THEN COALESCE(published_at, NOW()) ELSE NULL END
        WHERE slug = $1 AND version = $13
        RETURNING slug, title, eyebrow, summary, meta_description, sections, gallery,
                  status, owner_reviewed, version, updated_at, published_at`,
      [slug, values.title, values.eyebrow, values.summary, values.metaDescription,
        JSON.stringify(values.sections), JSON.stringify(values.gallery), status, values.ownerReviewed,
        nextVersion, user.id, nowPublished, input.version]
    );
    if (!result.rows[0]) throw new HttpError(409, "CONTENT_VERSION_CONFLICT", "This page changed since you opened it. Reload it before saving.");
    await writeAudit(tx, user.id, status === "PUBLISHED" ? "CONTENT_PAGE_PUBLISHED" : "CONTENT_PAGE_SAVED", "public_content_page", slug,
      { status, version: nextVersion, ownerReviewed: values.ownerReviewed }, requestId);
    return pageForStaff(result.rows[0]);
  });
}

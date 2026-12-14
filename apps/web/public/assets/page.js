const slug = window.location.pathname.split("/").filter(Boolean).at(-1) || "";
const statusNode = document.querySelector("#page-status");
document.querySelector("#year").textContent = String(new Date().getFullYear());

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function renderPage(page, demoMode = false, samplePage = false) {
  document.documentElement.lang = "en";
  document.title = `${page.title} | Al Aina Restaurant & Fastfood`;
  document.querySelector('meta[name="description"]').content = page.metaDescription;
  document.querySelector("#breadcrumb-current").textContent = page.title;
  document.querySelector("#page-eyebrow").textContent = page.eyebrow || "AL AINA";
  document.querySelector("#page-title").textContent = page.title;
  document.querySelector("#page-summary").textContent = page.summary;
  const demoBanner = document.querySelector("#demo-page-banner");
  demoBanner.hidden = !demoMode;
  demoBanner.querySelector("span").textContent = samplePage
    ? "Sample copy is shown for preview. Orders and reservation requests are disabled; replace placeholders before launch."
    : "Demo mode is active. Online orders and reservation requests are disabled until the restaurant verifies its content and settings.";
  statusNode.hidden = true;

  const sections = document.querySelector("#page-sections");
  for (const section of page.sections || []) {
    const article = document.createElement("section");
    article.className = "page-section";
    article.append(textElement("h2", "", section.heading), textElement("p", "", section.body));
    sections.append(article);
  }

  const gallery = document.querySelector("#page-gallery");
  for (const image of page.gallery || []) {
    const figure = document.createElement("figure");
    figure.className = "gallery-image";
    const media = document.createElement("img");
    media.src = image.src;
    media.alt = image.alt;
    media.loading = "lazy";
    media.decoding = "async";
    media.referrerPolicy = "no-referrer";
    figure.append(media);
    if (image.caption) figure.append(textElement("figcaption", "", image.caption));
    gallery.append(figure);
  }

  if (!sections.childElementCount && !gallery.childElementCount && !page.summary) {
    statusNode.textContent = "This page has no published information yet. Please return to the menu or contact the restaurant directly using its confirmed details.";
    statusNode.hidden = false;
  }
}

async function loadPage() {
  if (!/^[a-z-]{1,48}$/.test(slug)) {
    statusNode.textContent = "This page is not available. Return to the restaurant home page.";
    return;
  }
  try {
    const [configResponse, response] = await Promise.all([
      fetch("/api/v1/public/config", { cache: "no-store", credentials: "same-origin" }),
      fetch(`/api/v1/public/pages/${encodeURIComponent(slug)}`, { cache: "no-store", credentials: "same-origin" })
    ]);
    const config = await configResponse.json();
    const result = await response.json();
    if (response.status === 404 && config.demoMode && window.AL_AINA_DEMO_CONTENT?.pages?.[slug]) {
      renderPage(window.AL_AINA_DEMO_CONTENT.pages[slug], true, true);
      return;
    }
    if (response.status === 404) {
      statusNode.textContent = "This page has not been published yet. Please return to the restaurant home page.";
      return;
    }
    if (!response.ok || !result.page) throw new Error("PAGE_UNAVAILABLE");
    renderPage(result.page, Boolean(config.demoMode));
  } catch {
    statusNode.textContent = "Could not load this page. Check your connection and try again.";
  }
}

void loadPage();

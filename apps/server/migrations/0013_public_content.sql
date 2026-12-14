CREATE TABLE IF NOT EXISTS public_content_pages (
  slug TEXT PRIMARY KEY CHECK (slug IN ('story','offers','gallery','catering','contact','privacy','terms','refund-policy','delivery-policy','faq')),
  title TEXT NOT NULL,
  eyebrow TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  meta_description TEXT NOT NULL DEFAULT '',
  sections JSONB NOT NULL DEFAULT '[]'::JSONB CHECK (jsonb_typeof(sections) = 'array'),
  gallery JSONB NOT NULL DEFAULT '[]'::JSONB CHECK (jsonb_typeof(gallery) = 'array'),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED')),
  owner_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  reviewed_by_user_id TEXT REFERENCES users(id),
  updated_by_user_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  CHECK (status <> 'PUBLISHED' OR (owner_reviewed = TRUE AND length(summary) > 0 AND length(meta_description) > 0)),
  CHECK ((status = 'PUBLISHED') = (published_at IS NOT NULL))
);

INSERT INTO public_content_pages (slug, title, eyebrow)
VALUES
  ('story', 'Our story', 'AL AINA'),
  ('offers', 'Current offers', 'THE TABLE'),
  ('gallery', 'The gallery', 'A CLOSER LOOK'),
  ('catering', 'Catering enquiries', 'GATHER AROUND'),
  ('contact', 'Contact & location', 'FIND AL AINA'),
  ('privacy', 'Privacy notice', 'YOUR INFORMATION'),
  ('terms', 'Terms of service', 'BEFORE YOU ORDER'),
  ('refund-policy', 'Cancellation & refund policy', 'ORDERS & REFUNDS'),
  ('delivery-policy', 'Delivery information', 'SERVICE DETAILS'),
  ('faq', 'Frequently asked questions', 'HELP & INFORMATION')
ON CONFLICT (slug) DO NOTHING;

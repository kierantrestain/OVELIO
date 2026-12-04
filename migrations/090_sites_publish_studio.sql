-- O3D · Landing Page Studio 2.0 (docs/rebuild/OVELIO-3-TRACKER.md). Additive only.
-- Visit tracking choice per page: 'standard' records first-party page views; 'none' records only form submissions.
ALTER TABLE landing_pages ADD COLUMN tracking text NOT NULL DEFAULT 'standard' CHECK (tracking IN ('standard', 'none'));
-- Saved sections (designs of kind 'page_section') get an Insert-panel category.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS section_category text NOT NULL DEFAULT 'Saved';

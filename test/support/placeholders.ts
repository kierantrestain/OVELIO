// Test support (O3-D5): templates mark invented content as required placeholders, and publishing refuses them. Tests that
// publish a template stand in for the author who has written their own content: the markers are removed from the saved
// design, exactly as editing each placeholder's text in the builder would.
type Pages = typeof import('../../src/server/sites/pages');
type Author = Parameters<Pages['publishPage']>[1];

export const withoutPlaceholders = (markup: string) => markup
  .replace(/\sdata-ov-placeholder="(?:required|optional)"/g, '')
  .replace(/\bov-ph-(?:required|optional)\b/g, '');

export async function fillPlaceholders(pages: Pages, pageId: string, user: Author) {
  const { designId } = await pages.designFor(pageId);
  const design = await pages.loadDesign(designId);
  const html = withoutPlaceholders(design.html);
  if (html !== design.html) await pages.saveDesign(designId, { version: design.version, document: design.document, html, css: design.css }, user);
}

/** Publishes a page created from a template after its author has replaced the placeholders. */
export async function publishFilled(pages: Pages, pageId: string, user: Author) {
  await fillPlaceholders(pages, pageId, user);
  return pages.publishPage(pageId, user);
}

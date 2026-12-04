// OVELIO 3.0 shared placeholder contract (O3-D5, lead-owned). Templates mark content a customer must supply with
// `data-ov-placeholder="required"` (must be replaced or removed before publishing or sending) or
// `data-ov-placeholder="optional"` (a suggestion the user may keep, edit or delete). The marker sits on the element
// that holds the placeholder text, e.g. <p data-ov-placeholder="required" data-ov-hint="Add a real customer quote">…</p>.
// In MJML the attribute is written as css-class="ov-ph-required" / "ov-ph-optional", which survives compilation as a
// class, so both forms are detected in compiled HTML.

export type PlaceholderKind = 'required' | 'optional';
export type PlaceholderHit = { kind: PlaceholderKind; hint: string; excerpt: string };

const attributePattern = /<([a-z][a-z0-9-]*)\b[^>]*\bdata-ov-placeholder\s*=\s*["'](required|optional)["'][^>]*>([\s\S]{0,160})/gi;
const classPattern = /<([a-z][a-z0-9-]*)\b[^>]*\bclass\s*=\s*["'][^"']*\bov-ph-(required|optional)\b[^"']*["'][^>]*>([\s\S]{0,160})/gi;
const hintPattern = /\bdata-ov-hint\s*=\s*["']([^"']*)["']/i;
const textOf = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/** Every placeholder still present in HTML or MJML, in document order. */
export function findPlaceholders(markup: string): PlaceholderHit[] {
  const hits: { index: number; hit: PlaceholderHit }[] = [];
  for (const pattern of [attributePattern, classPattern]) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(markup); match; match = pattern.exec(markup)) {
      const tag = match[0].slice(0, match[0].indexOf('>') + 1);
      hits.push({ index: match.index, hit: { kind: match[2].toLowerCase() as PlaceholderKind, hint: hintPattern.exec(tag)?.[1] ?? '', excerpt: textOf(match[3]) } });
    }
  }
  return hits.sort((a, b) => a.index - b.index).map(item => item.hit);
}

/** Required placeholders block publishing and sending; the message names each one so the user can find it. */
export function unresolvedRequired(markup: string): PlaceholderHit[] {
  return findPlaceholders(markup).filter(hit => hit.kind === 'required');
}

export function describePlaceholders(hits: PlaceholderHit[]): string {
  if (!hits.length) return '';
  const names = hits.slice(0, 5).map(hit => `“${hit.hint || hit.excerpt || 'placeholder'}”`).join(', ');
  return `${hits.length} required placeholder${hits.length === 1 ? ' still needs' : 's still need'} real content or removal: ${names}${hits.length > 5 ? '…' : ''}.`;
}

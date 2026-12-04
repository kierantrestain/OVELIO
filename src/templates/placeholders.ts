// OVELIO 3.0 shared placeholder contract (O3-D5, lead-owned). Templates mark content a customer must supply with
// `data-ov-placeholder="required"` (must be replaced or removed before publishing or sending) or
// `data-ov-placeholder="optional"` (a suggestion the user may keep, edit or delete). The marker sits on the element
// that holds the placeholder text, e.g. <span data-ov-placeholder="required" data-ov-hint="Add a real customer quote"
// data-ov-sample="Sample quote">Sample quote</span>. When `data-ov-sample` is present, editing the text in place
// resolves the placeholder: it only counts while the element still shows the sample text. In MJML the class form
// css-class="ov-ph-required" / "ov-ph-optional" survives compilation as a class, so both forms are detected.

export type PlaceholderKind = 'required' | 'optional';
export type PlaceholderHit = { kind: PlaceholderKind; hint: string; excerpt: string };

const attributePattern = /<([a-z][a-z0-9-]*)\b[^>]*\bdata-ov-placeholder\s*=\s*["'](required|optional)["'][^>]*>/gi;
const classPattern = /<([a-z][a-z0-9-]*)\b[^>]*\bclass\s*=\s*["'][^"']*\bov-ph-(required|optional)\b[^"']*["'][^>]*>/gi;
const hintPattern = /\bdata-ov-hint\s*=\s*"([^"]*)"|\bdata-ov-hint\s*=\s*'([^']*)'/i;
const samplePattern = /\bdata-ov-sample\s*=\s*"([^"]*)"|\bdata-ov-sample\s*=\s*'([^']*)'/i;

const decode = (value: string) => value.replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&');
const textOf = (html: string) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** The element's own content: up to its matching close tag (nested elements of the same name are counted). */
function innerOf(markup: string, tag: string, from: number) {
  const tags = new RegExp(`<${tag}\\b[^>]*>|</${tag}\\s*>`, 'gi');
  tags.lastIndex = from;
  let depth = 1;
  for (let match = tags.exec(markup); match; match = tags.exec(markup)) {
    depth += match[0][1] === '/' ? -1 : 1;
    if (depth === 0) return markup.slice(from, match.index);
  }
  return markup.slice(from, from + 160);
}

/** Every placeholder still present in HTML or MJML, in document order. */
export function findPlaceholders(markup: string): PlaceholderHit[] {
  const hits: { index: number; hit: PlaceholderHit }[] = [];
  for (const pattern of [attributePattern, classPattern]) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(markup); match; match = pattern.exec(markup)) {
      const tag = match[0];
      const inner = textOf(innerOf(markup, match[1], match.index + tag.length));
      const sample = samplePattern.exec(tag);
      if (sample && textOf(sample[1] ?? sample[2] ?? '') !== inner) continue;
      const hint = hintPattern.exec(tag);
      hits.push({ index: match.index, hit: { kind: match[2].toLowerCase() as PlaceholderKind, hint: decode(hint?.[1] ?? hint?.[2] ?? ''), excerpt: inner.slice(0, 80) } });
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

const attr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Marks already-escaped inline HTML as a placeholder. Editing the text resolves it; deleting the element removes it. */
export function placeholder(html: string, hint: string, kind: PlaceholderKind = 'required', tag = 'span') {
  return `<${tag} data-ov-placeholder="${kind}" data-ov-hint="${attr(hint)}" data-ov-sample="${attr(textOf(html))}">${html}</${tag}>`;
}

// O3C: newsletter schedule time zones and the studio block library (no database).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { utcToZoned, zonedToUtc } from '../../src/components/studio/zoned-time';
import { studioBlocks } from '../../src/components/studio/blocks';
import { compileMjml, wrapFragment } from '../../src/server/studio/compile';
import { findPlaceholders } from '../../src/templates/placeholders';

test('O3C-10 a wall-clock time in a named zone converts to the right instant, across daylight saving', () => {
  assert.equal(zonedToUtc('2026-12-10T09:00', 'Europe/London'), '2026-12-10T09:00:00.000Z');
  assert.equal(zonedToUtc('2026-07-10T09:00', 'Europe/London'), '2026-07-10T08:00:00.000Z');
  assert.equal(zonedToUtc('2026-07-10T09:00', 'America/New_York'), '2026-07-10T13:00:00.000Z');
  assert.equal(zonedToUtc('2026-12-10T09:00', 'Australia/Sydney'), '2026-12-09T22:00:00.000Z');
  assert.equal(utcToZoned('2026-07-10T13:00:00.000Z', 'America/New_York'), '2026-07-10T09:00');
  assert.equal(zonedToUtc('not a time', 'UTC'), null);
  assert.equal(zonedToUtc('2026-12-10T09:00', 'Mars/Olympus'), null);
});

test('O3C-11 the block library covers the newsletter building blocks and every block compiles', async () => {
  const brand = {
    name: 'Northfield', logoUrl: '', logoWidth: 140, primary: '#1f5c4a', accent: '#f59e0b', text: '#111827', muted: '#6b7280', background: '#f3f4f6', surface: '#ffffff',
    headingFont: 'Arial, sans-serif', bodyFont: 'Arial, sans-serif', website: 'https://northfield-studio.co.uk', footerText: 'Footer', social: [], buttonRadius: 6, buttonStyle: 'filled' as const, updatedAt: null,
  };
  const blocks = studioBlocks(brand);
  const labels = blocks.map(block => block.label);
  for (const needed of ['Heading', 'Text', 'Image', 'Button', 'Divider', 'Spacer', '2 columns', 'Article card', 'Quote', 'Social links', 'Product card', 'Video thumbnail', 'Brand header', 'Brand footer']) {
    assert.ok(labels.includes(needed), needed);
  }
  for (const block of blocks) {
    const fragment = block.content.startsWith('<mj-section') ? block.content : `<mj-section><mj-column>${block.content}</mj-column></mj-section>`;
    const compiled = await compileMjml(wrapFragment(fragment));
    assert.deepEqual(compiled.errors, [], block.label);
    assert.ok(compiled.html.length > 100, block.label);
  }
  const quote = blocks.find(block => block.id === 'ov-quote')!;
  const compiled = await compileMjml(wrapFragment(quote.content));
  assert.equal(findPlaceholders(compiled.html)[0]?.kind, 'optional', 'the quote is marked as an optional placeholder for a real, permitted quote');
  const footer = blocks.find(block => block.id === 'ov-brand-footer')!;
  assert.match(footer.content, /\{\{unsubscribe_url\}\}/);
  assert.match(footer.content, /\{\{workspace\.address\}\}/);
});

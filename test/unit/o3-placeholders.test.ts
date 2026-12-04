import assert from 'node:assert/strict';
import test from 'node:test';
import { describePlaceholders, findPlaceholders, unresolvedRequired } from '../../src/templates/placeholders';

test('O3E-01 placeholders are found by attribute and MJML class, required ones block', () => {
  const html = '<p data-ov-placeholder="required" data-ov-hint="Add a real customer quote">“Quote”</p>'
    + '<div class="mj-column ov-ph-optional">Optional stat</div><p>Plain</p>';
  const hits = findPlaceholders(html);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.map(hit => hit.kind), ['required', 'optional']);
  assert.equal(unresolvedRequired(html).length, 1);
  assert.match(describePlaceholders(unresolvedRequired(html)), /Add a real customer quote/);
  assert.equal(unresolvedRequired('<p>Done</p>').length, 0);
});

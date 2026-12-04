import assert from 'node:assert/strict';
import test from 'node:test';
import { describePlaceholders, findPlaceholders, placeholder, unresolvedRequired } from '../../src/templates/placeholders';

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

test('O3E-02 a placeholder with a sample resolves once its text is edited in place', () => {
  const marked = placeholder('Sample &amp; quote <strong>here</strong>', 'Add a real quote');
  assert.equal(unresolvedRequired(`<div>${marked}</div>`).length, 1);
  assert.equal(unresolvedRequired(`<div>${marked}</div>`)[0].excerpt, 'Sample & quote here');
  const edited = marked.replace('Sample &amp; quote', 'A real customer said this');
  assert.equal(unresolvedRequired(edited).length, 0);
  const nested = '<span data-ov-placeholder="required" data-ov-sample="A B">A <span>B</span></span> after';
  assert.equal(unresolvedRequired(nested).length, 1);
});

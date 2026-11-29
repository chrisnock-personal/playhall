import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClueWordsConfigPicker, customWordsText } from './cluewordsConfig';

test('the host word field works with both parsed words and text being typed', () => {
  assert.equal(customWordsText({ custom: ['CAT', 'SNOW WHITE'] }), 'CAT\nSNOW WHITE');
  assert.equal(customWordsText({ custom: 'CAT, DOG' }), 'CAT, DOG');
  assert.equal(customWordsText(null), '');
});

test('the room config picker offers one word per line, up to 60', () => {
  const html = renderToStaticMarkup(createElement(ClueWordsConfigPicker, {
    value: { custom: ['CAT', 'DOG'] }, onChange: () => {},
  }));
  assert.match(html, /Four players in two teams/);
  assert.match(html, /Your own words \(optional\)/);
  assert.match(html, /One word per line, or separated by commas/);
  assert.match(html, /CAT/);
  assert.match(html, /DOG/);
  assert.match(html, /maxLength="2000"/);
  assert.match(html, /up to 60 words/);
});

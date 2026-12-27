import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClueWordsConfigPicker, customWordsText, syncedDraft } from './cluewordsConfig';
import { PICTURE_FALLBACK, PICTURE_WORDS, pictureFor } from './cluewordsPictures';
import { clueWords, wordsFor } from '../../shared/games/cluewords';

test('the host word field works with both parsed words and text being typed', () => {
  assert.equal(customWordsText({ custom: ['CAT', 'SNOW WHITE'] }), 'CAT\nSNOW WHITE');
  assert.equal(customWordsText({ custom: 'CAT, DOG' }), 'CAT, DOG');
  assert.equal(customWordsText(null), '');
});

test('the word box keeps what the host is typing until it is left', () => {
  // Typed commas and new lines must survive while focused; the room copy wins after blur.
  assert.equal(syncedDraft('CAT,', 'CAT\nDOG', true), 'CAT,');
  assert.equal(syncedDraft('CAT,', 'CAT\nDOG', false), 'CAT\nDOG');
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

test('the host can turn picture cards on, and every built-in word has one', () => {
  const on = renderToStaticMarkup(createElement(ClueWordsConfigPicker, {
    value: { custom: [], picture: true }, onChange: () => {},
  }));
  assert.match(on, /Picture cards \(word labels hidden\)/);
  assert.match(on, /checked=""/, 'the toggle is on');
  const off = renderToStaticMarkup(createElement(ClueWordsConfigPicker, {
    value: { custom: [], picture: false }, onChange: () => {},
  }));
  assert.doesNotMatch(off, /checked=""/, 'the toggle is off by default');

  const built = wordsFor(clueWords.defaultConfig);
  assert.deepEqual([...PICTURE_WORDS].sort(), [...built].sort(), 'one card for every built-in word');
  for (const word of built) assert.equal(pictureFor(word), `/cluewords-pictures/${word.toLowerCase()}.svg`);
  assert.equal(pictureFor('MY OWN WORD'), null);
  assert.equal(PICTURE_FALLBACK, '/cluewords-pictures/fallback.svg');
});

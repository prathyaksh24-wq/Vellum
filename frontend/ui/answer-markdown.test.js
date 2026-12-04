import {test, expect} from 'vitest';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import '../../design/Velllum/uploads/components/answer-markdown.js';
window.React = React;

test('renders formatting, lists and tables as semantic elements', () => {
  const html = renderToStaticMarkup(window.VellumUI.AnswerMarkdown({text:'### Brief\n\n**Useful** and `code`\n\n- One\n- Two\n\n| Team | Score |\n| --- | --- |\n| A | 2 |'}));
  expect(html).toContain('<strong>Useful</strong>');
  expect(html).toContain('<code>code</code>');
  expect(html).toContain('<ul>');
  expect(html).toContain('<table>');
  expect(html).not.toContain('###');
});

test('escapes untrusted HTML and blocks unsafe link schemes', () => {
  const html = renderToStaticMarkup(window.VellumUI.AnswerMarkdown({text:'<img src=x onerror=alert(1)> [click](javascript:alert) [source](https://example.com)'}));
  expect(html).not.toContain('<img');
  expect(html).not.toContain('href="javascript:');
  expect(html).toContain('href="https://example.com"');
  expect(html).toContain('noopener noreferrer');
});

test('bare web addresses become links, without trailing punctuation', () => {
  const html = renderToStaticMarkup(window.VellumUI.AnswerMarkdown({text:'**Repo:** https://github.com/NodeOps-app/createos-sandbox.\n\n**Link:** https://www.producthunt.com/products/createos?utm_campaign=a&utm_source=Application%3A+Vellum\n\nSee (https://createos.sh) or <https://x.dev/docs>, and **https://bold.example/a**'}));
  expect(html).toContain('<a href="https://github.com/NodeOps-app/createos-sandbox" target="_blank" rel="noopener noreferrer" class="answer-url">https://github.com/NodeOps-app/createos-sandbox</a>.');
  expect(html).toContain('href="https://www.producthunt.com/products/createos?utm_campaign=a&amp;utm_source=Application%3A+Vellum"');
  expect(html).toContain('href="https://createos.sh"');
  expect(html).toContain('href="https://x.dev/docs"');
  expect(html).toContain('<strong><a href="https://bold.example/a"');
  expect(html).not.toContain('&lt;https');
});

test('a markdown link still shows its label, not the address', () => {
  const html = renderToStaticMarkup(window.VellumUI.AnswerMarkdown({text:'[CreateOS](https://createos.sh) and `https://not.a.link/in-code`'}));
  expect(html).toContain('>CreateOS</a>');
  expect(html).toContain('<code>https://not.a.link/in-code</code>');
});

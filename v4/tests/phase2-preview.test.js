#!/usr/bin/env node
'use strict';
/* v4 Phase 2 — safe Markdown renderer tests (XSS / raw HTML / link protocols / escaping). */
const assert = require('assert');
const P = require('../web/preview.js');

// basic structure
let html = P.renderMarkdownSafe('# 标题\n\n段落 **粗体** 和 *斜体* 以及 `code`。\n\n- 项一\n- 项二\n\n1. 第一\n2. 第二\n\n> 引用\n\n---\n\n```js\nconst a = 1 < 2;\n```');
assert.ok(html.includes('<h1>标题</h1>'));
assert.ok(html.includes('<strong>粗体</strong>'));
assert.ok(html.includes('<em>斜体</em>'));
assert.ok(html.includes('<code>code</code>'));
assert.ok(html.includes('<ul><li>项一</li><li>项二</li></ul>'));
assert.ok(html.includes('<ol><li>第一</li><li>第二</li></ol>'));
assert.ok(html.includes('<blockquote>引用</blockquote>'));
assert.ok(html.includes('<hr>'));
assert.ok(html.includes('<pre><code>const a = 1 &lt; 2;</code></pre>'));

// raw HTML is escaped, never emitted as elements
const xssInputs = [
  '<script>window.__xss=1</script>',
  '<img src=x onerror="window.__xss=1">',
  '<iframe src="https://evil.test"></iframe>',
  '<svg onload="alert(1)"></svg>',
  '<a href="javascript:alert(1)">x</a>',
  '<div onclick="alert(1)">x</div>',
  '<style>body{display:none}</style>'
];
for (const input of xssInputs) {
  const out = P.renderMarkdownSafe(input);
  assert.strictEqual(/<script/i.test(out), false, 'no script tag for ' + input);
  assert.strictEqual(/<img/i.test(out), false, 'no img tag for ' + input);
  assert.strictEqual(/<iframe/i.test(out), false);
  assert.strictEqual(/<svg/i.test(out), false);
  assert.strictEqual(/<style/i.test(out), false);
  assert.strictEqual(/<[a-z][^>]*\son\w+\s*=/i.test(out), false, 'no event attribute in generated tags for ' + input);
  assert.strictEqual(/<[a-z][^>]*\s(onerror|onclick)\s*=/i.test(out), false);
  assert.strictEqual(/<a[^>]+href="javascript:/i.test(out), false, 'no javascript anchor for ' + input);
  assert.ok(out.includes('&lt;'), 'raw HTML escaped for ' + input);
}

// link protocols: only http/https become anchors
html = P.renderMarkdownSafe('[ok](https://example.test/a?x=1&y=2) [http](http://example.test) [bad](javascript:alert(1)) [data](data:text/html,<script>alert(1)</script>) [rel](/local/path)');
assert.ok(html.includes('<a href="https://example.test/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">ok</a>'));
assert.ok(html.includes('<a href="http://example.test" target="_blank" rel="noopener noreferrer">http</a>'));
assert.strictEqual(/href="javascript:/i.test(html), false, 'javascript link not a href');
assert.strictEqual(/href="data:/i.test(html), false, 'data link not a href');
assert.strictEqual(/href="\/local/i.test(html), false, 'relative link not a href');
assert.ok(html.includes('bad (javascript:alert(1))'), 'unsafe link rendered as text');
assert.strictEqual((html.match(/<a /g) || []).length, 2);

// link text and URL with HTML/quote attempts
html = P.renderMarkdownSafe('[<img src=x onerror=alert(1)>](https://example.test/" onmouseover="alert(1))');
assert.strictEqual(/<img/i.test(html), false);
assert.strictEqual(/<[a-z][^>]*\son\w+\s*=/i.test(html), false);
assert.strictEqual(/<a[^>]*\sonmouseover\s*=/i.test(html), false, 'quote in URL cannot break out of href attribute');
assert.ok(html.includes('&lt;img'), 'link text HTML is escaped');
// a URL containing a quote is rejected as unsafe (rendered as text, not an anchor)
assert.strictEqual(/href="https:\/\/example\.test\/&quot;/i.test(html), false);

// links must not auto-load remote resources: no img/script/link tags generated
html = P.renderMarkdownSafe('![alt](https://example.test/x.png)');
assert.strictEqual(/<img/i.test(html), false, 'markdown images not rendered as img');

// inline code protects HTML and markdown syntax
html = P.renderMarkdownSafe('`<b>not bold</b> **not strong**`');
assert.ok(html.includes('<code>&lt;b&gt;not bold&lt;/b&gt; **not strong**</code>'));
assert.strictEqual(html.includes('<b>'), false);

// code fence escapes HTML
html = P.renderMarkdownSafe('```\n<script>alert(1)</script>\n```');
assert.strictEqual(/<script/i.test(html), false);
assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

// escaping &, quotes
assert.strictEqual(P.escapeHtml(`<a href="x" title='y'>&`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;');
assert.strictEqual(P.safeUrl('javascript:alert(1)'), null);
assert.strictEqual(P.safeUrl('https://example.test'), 'https://example.test');

// empty / null / CRLF
assert.strictEqual(P.renderMarkdownSafe(''), '');
assert.strictEqual(P.renderMarkdownSafe(null), '');
assert.ok(P.renderMarkdownSafe('a\r\nb').includes('<p>a<br>b</p>'));

// heading with inline HTML escaped
html = P.renderMarkdownSafe('# <img src=x onerror=1>');
assert.strictEqual(/<img/i.test(html), false);
assert.ok(html.includes('<h1>&lt;img src=x onerror=1&gt;</h1>'));

console.log('v4 phase2 preview (safe markdown) tests OK');

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { Script, runInNewContext } from 'node:vm';
import parser from '../src/parser.js';
import dom from '../src/dom-fallback.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = path => readFileSync(join(root, path));
const manifest = JSON.parse(read('manifest.json'));
const origin = 'https://chatgpt.com';
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, 'ChatGPT Markdown Exporter (In-Page)');
assert.equal(manifest.version, '1.0.0');
assert.deepEqual(manifest.permissions, ['storage']);
assert.deepEqual(manifest.host_permissions, [origin + '/*']);
assert.deepEqual(manifest.content_scripts.map(s => [s.run_at, s.world, ...s.js]), [
  ['document_start', 'MAIN', 'src/hook-main.js'],
  ['document_start', undefined, 'src/hook-iso.js'],
  ['document_idle', undefined, 'src/parser.js', 'src/dom-fallback.js', 'src/ui.js']
]);
for (const script of manifest.content_scripts) {
  assert.deepEqual(script.matches, manifest.host_permissions);
  for (const path of script.js) new Script(read(path).toString(), { filename: path });
}
for (const size of [16, 48, 128]) {
  assert.equal(manifest.icons[size], 'icons/icon' + size + '.png');
  const bytes = read(manifest.icons[size]);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16), size);
  assert.equal(bytes.readUInt32BE(20), size);
  const chunks = [];
  for (let i = 8; i < bytes.length;) {
    const end = i + 8 + bytes.readUInt32BE(i);
    const tag = bytes.toString('ascii', i + 4, i + 8);
    chunks.push(tag);
    let crc = -1;
    for (const byte of bytes.subarray(i + 4, end)) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) * 0xedb88320);
    }
    assert.equal(bytes.readUInt32BE(end), ~crc >>> 0);
    if (tag === 'IDAT') assert.equal(inflateSync(bytes.subarray(i + 8, end)).length, size * (1 + size * 4));
    i = end + 4;
  }
  assert.deepEqual(chunks, ['IHDR', 'IDAT', 'IEND']);
}

const id = '12345678-1234-abcd-9012-abcdef123456';
for (const path of ['', '/g/g-xxx', '/g/g-p-xxx/project', '/project/abc', '/x/y']) {
  assert.equal(parser.parseConversationId(origin + path + '/c/' + id + '?a=b'), id);
}
for (const path of ['/', '/share/abc', '/share/c/' + id, '/c/abc', 'https://example.com/c/' + id]) {
  assert.equal(parser.parseConversationId(path), null);
}
const options = { exportedAt: new Date(2026, 0, 2, 3, 4), url: origin + '/c/' + id + '?x=1#test' };
const mapping = { root: { parent: null } };
const raw = { title: 'Fixture', current_node: 'root', mapping };
function add(key, role, content, metadata = {}, channel = 'final') {
  if (typeof content === 'string') content = { content_type: 'text', parts: [content] };
  mapping[key] = { parent: raw.current_node, message: {
    author: { role }, channel, content, metadata, create_time: Object.keys(mapping).length
  } };
  raw.current_node = key;
}
add('system', 'system', 'DROP');
add('hidden', 'assistant', 'DROP', { is_visually_hidden_from_conversation: true });
for (const content_type of ['user_editable_context', 'model_editable_context']) {
  add(content_type, 'user', { content_type, parts: ['DROP'] });
}
add('question', 'user', 'Question', { attachments: [{ name: 'notes.pdf', mime_type: 'application/pdf' }] });
add('other', 'assistant', 'DROP branch');
raw.current_node = 'question';
add('tool', 'tool', 'DROP search');
add('files', 'tool', { content_type: 'multimodal_text', parts: ['DROP file'] });
add('pic', 'tool', { content_type: 'multimodal_text', parts: ['DROP context',
  { content_type: 'image_asset_pointer', asset_pointer: 'file-id' }] });
add('thinking', 'assistant', { content_type: 'thoughts', thoughts: [{ summary: 'Plan', content: 'Steps' }] });
add('comment', 'assistant', 'Commentary', {}, 'commentary');
add('recap', 'assistant', { content_type: 'reasoning_recap', content: '', text: 'Recap' });
const code = '```js\n  const x = "a  b !";\n```';
const math = '\\[x  +  y = \\frac{1}{2}\\]';
add('answer', 'assistant', [
  'Read \uE200entity\uE202["book","Title"]\uE201 \uE200cite\uE202turn0search0\uE201 .',
  '\uE200url\uE202Site\uE202https://example.org/a?q=1&utm_source=chatgpt.com\uE201',
  code, math
].join('\n\n'));
const normalized = parser.normalizeConversation(raw, options);
assert.deepEqual(normalized.turns.map(t => t.role), ['user', 'assistant']);
const md = parser.conversationToMarkdown(raw, options);
assert.equal(md, parser.renderMarkdown(normalized));
assert.ok(md.startsWith('# Fixture\n\n> 导出时间：2026-01-02 03:04 | 来源：' + origin + '/c/' + id + '\n\n---\n\n'));
for (const s of ['## User\n\n> 📎 附件：`notes.pdf`', '## ChatGPT\n\n_[图片]_', 'Read Title.',
  '[Site](https://example.org/a?q=1)', code, math]) assert.ok(md.includes(s), s);
assert.doesNotMatch(md, /DROP|Plan|Steps|Commentary|Recap|turn0|[\uE000-\uF8FF]|utm_source/);
const full = parser.conversationToMarkdown(raw, { ...options, includeReasoning: true });
assert.equal(full.match(/<details><summary>思考过程<\/summary>/g).length, 3);
for (const value of ['Plan', 'Steps', 'Commentary', 'Recap']) assert.ok(full.includes(value));
mapping.root.parent = 'answer';
assert.equal(parser.conversationToMarkdown(raw, options), md);
assert.deepEqual(parser.normalizeConversation({ mapping: { a: mapping.answer, b: mapping.question } })
  .turns.map(t => t.role), ['user', 'assistant']);

function el(tag, attrs = {}, ...children) {
  const childNodes = children.map(n => typeof n === 'string' ? { nodeType: 3, textContent: n } : n);
  return { tagName: tag.toUpperCase(), nodeType: 1, childNodes, getAttribute: k => attrs[k],
    textContent: childNodes.map(n => n.textContent).join('') };
}
const katex = tex => el('span', { class: 'katex' },
  el('math', {}, 'DUPLICATE', el('annotation', { encoding: 'application/x-tex' }, tex)),
  el('span', { class: 'katex-html' }, 'DUPLICATE'));
const row = (tag, a, b) => el('tr', {}, el(tag, {}, a), el(tag, {}, b));
const doc = { title: 'DOM - ChatGPT', querySelectorAll: s => s === '[data-message-author-role]' ? [
  el('div', { 'data-message-author-role': 'user' }, 'Prompt'),
  el('div', { 'data-message-author-role': 'assistant' },
    el('p', {}, 'Inline ', katex('x^2'), ' here'),
    el('span', { class: 'katex-display' }, katex('\\alpha')),
    el('pre', {}, el('div', {}, 'python', el('button', {}, 'Copy code')),
      el('code', {}, 'print("```")\n\n\nprint(1)')),
    el('pre', {}, el('button', {}, '复制代码'), el('code', { class: 'language-js' }, 'a()')),
    el('table', {}, el('thead', {}, row('th', 'A', 'B')), el('tbody', {}, row('td', '1', '2'))),
    el('ul', {}, el('li', {}, 'outer', el('ol', {}, el('li', {}, 'inner')))),
    el('blockquote', {}, el('strong', {}, 'bold'), el('br'), el('i', {}, 'italic')),
    el('div', { role: 'button' }, 'DROP'), el('span', { class: 'sr-only' }, 'DROP'))
] : [] };
assert.equal(dom.extractTurnsFromDom(doc).length, 2);
const rendered = dom.domToMarkdown(doc, options);
for (const s of ['# DOM\n\n> 导出时间：', 'Inline $x^2$ here', '$$\\alpha$$',
  '````python\nprint("```")\n\n\nprint(1)\n````', '```js\na()\n```',
  '| A | B |\n| --- | --- |\n| 1 | 2 |', '- outer\n  1. inner', '> **bold**  \n> *italic*']) {
  assert.ok(rendered.includes(s), s + '\n' + rendered);
}
assert.doesNotMatch(rendered, /DUPLICATE|Copy|复制|DROP/);
assert.equal(rendered.match(/x\^2|\\alpha/g).length, 2);
assert.equal(dom.domToMarkdown({ querySelectorAll: () => [] }), '');

const fastTimeout = (fn, ms) => {
  const t = setTimeout(fn, Math.min(ms, 20));
  if (ms >= 5000) t.unref?.();
  return t;
};
const fastAbort = { timeout: () => undefined };
const calls = [];
const sandbox = { self: {}, URL, AbortSignal: fastAbort, fetch: async (url, init) => {
  calls.push({ url, init });
  return { ok: true, json: async () => url.endsWith('/session') ? { accessToken: 'fixture' } : raw };
} };
for (const file of ['parser', 'dom-fallback']) runInNewContext(read('src/' + file + '.js').toString(), sandbox);
const browser = sandbox.self.__cgptMdExporter;
assert.equal(browser.domFallback.domToMarkdown(doc, options), rendered);
assert.equal(await browser.parser.fetchConversationJson(id), raw);
assert.deepEqual(calls.map(c => c.url), [origin + '/api/auth/session', origin + '/backend-api/conversation/' + id]);
assert.ok(calls.every(c => c.init.credentials === 'include'));
assert.equal(calls[1].init.headers.authorization, 'Bearer fixture');
sandbox.fetch = async () => ({ ok: false, status: 403 });
await assert.rejects(browser.parser.fetchConversationJson(id, 'fixture'), /403/);
browser.token = null;
sandbox.fetch = async () => ({ ok: true, json: async () => ({}) });
await assert.rejects(browser.parser.fetchConversationJson(id), /Missing session token/);
// Exercise the actual content scripts with a small in-memory browser surface.
const actions = {}, controls = new Map(), mounts = new Set();
const listeners = new Map();
let copied, saved, observer, download, blob, requests = 0;
const shadow = {
  append() {},
  querySelector(selector) {
    if (!controls.has(selector)) controls.set(selector, { setAttribute() {} });
    return controls.get(selector);
  }
};
const html = {
  classList: { contains: name => name === 'dark' },
  append(node) { mounts.add(node); node.parentNode = this; }
};
const page = {
  ...doc, documentElement: html,
  addEventListener(type, fn) {
    actions[type] = fn;
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  },
  removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
  dispatchEvent(event) {
    for (const fn of [...(listeners.get(event.type) || [])]) fn(event);
  },
  createElement(tag) {
    return {
      tag, attachShadow: () => shadow, remove() {},
      toggleAttribute(name, value) { this[name] = value; },
      click() { download = this.download; }
    };
  }
};
class MockURL extends URL {
  static createObjectURL(value) { blob = value; return 'blob:mock'; }
}
class MockXHR {}
MockXHR.prototype.setRequestHeader = () => {};
const context = {
  document: page, location: { href: options.url }, URL: MockURL, Blob, AbortSignal: fastAbort,
  XMLHttpRequest: MockXHR,
  addEventListener: page.addEventListener,
  CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  MutationObserver: class { constructor(callback) { observer = callback; } observe() {} },
  setTimeout: fastTimeout, clearTimeout,
  chrome: { storage: { local: {
    get: async () => ({ includeReasoning: false }), set: async value => { saved = value; }
  } } },
  navigator: { clipboard: { writeText: async text => { copied = text; } } },
  fetch: async () => { requests++; throw new Error('offline'); }
};
context.self = context.window = context;
const inject = () => {
  for (const script of manifest.content_scripts) {
    for (const file of script.js) runInNewContext(read(file).toString(), context);
  }
};
inject();
inject();
assert.equal(mounts.size, 1);
const [host] = mounts;
assert.equal(host.id, 'cgpt-md-exporter-root');
assert.equal(host.dark, true);
mounts.clear();
host.parentNode = null;
observer();
assert.ok(mounts.has(host));
actions.pageshow();
await controls.get('#copy').onclick();
assert.ok(copied.includes('Inline $x^2$ here'));
assert.equal(requests, 1);
controls.get('#settings').onclick();
assert.equal(controls.get('label').hidden, false);
controls.get('input').checked = true;
await controls.get('input').onchange();
assert.equal(saved.includeReasoning, true);
context.location.href = origin + '/share/abc';
actions.keydown({ code: 'KeyM', altKey: true, shiftKey: true, preventDefault() {} });
await new Promise(resolve => setImmediate(resolve));
assert.match(download, /^DOM-\d{4}-\d{2}-\d{2}\.md$/);
assert.match(await blob.text(), /来源：https:\/\/chatgpt\.com\/share\/abc/);
assert.equal(requests, 1);
context.location.href = options.url;
context.fetch = sandbox.fetch = async url => ({
  ok: true, json: async () => url.endsWith('/session') ? { accessToken: 'fixture' } : raw
});
await controls.get('#copy').onclick();
assert.match(copied, /^# Fixture/);
assert.match(copied, /Commentary/);

// Verify MAIN-world Bearer capture + request-token replay when /api/auth/session 404s.
context.self.__cgptMdExporter.token = null;
const hookAuthHeaders = [];
const tokenSandbox = {
  window: null, document: {
    _l: new Map(),
    addEventListener(t, fn) { if (!this._l.has(t)) this._l.set(t, new Set()); this._l.get(t).add(fn); },
    removeEventListener(t, fn) { this._l.get(t)?.delete(fn); },
    dispatchEvent(ev) { for (const fn of [...(this._l.get(ev.type) || [])]) fn(ev); }
  },
  CustomEvent: context.CustomEvent,
  XMLHttpRequest: class {},
  URL, AbortSignal: fastAbort, setTimeout: fastTimeout, clearTimeout,
  fetch: async (url, init) => {
    hookAuthHeaders.push({ url, auth: init?.headers?.authorization });
    if (String(url).endsWith('/session')) return { ok: false, status: 404 };
    return { ok: true, json: async () => raw };
  }
};
tokenSandbox.XMLHttpRequest.prototype.setRequestHeader = () => {};
tokenSandbox.self = tokenSandbox.window = tokenSandbox;
tokenSandbox.window.addEventListener = () => {};
runInNewContext(read('src/hook-main.js').toString(), tokenSandbox);
// Simulate traffic captured BEFORE hook-iso.js / parser.js load:
await tokenSandbox.window.fetch(origin + '/backend-api/me', { headers: { Authorization: 'Bearer captured-jwt-1' } });
runInNewContext(read('src/hook-iso.js').toString(), tokenSandbox);
runInNewContext(read('src/parser.js').toString(), tokenSandbox);
const fetchedFromHook = await tokenSandbox.self.__cgptMdExporter.parser.fetchConversationJson(id);
assert.equal(fetchedFromHook, raw);
assert.equal(hookAuthHeaders.at(-1).auth, 'Bearer captured-jwt-1');
// Verify XHR header capture also updates token:
const xhr = new tokenSandbox.XMLHttpRequest();
xhr.setRequestHeader('Authorization', 'Bearer xhr-jwt-2');
assert.equal(tokenSandbox.self.__cgptMdExporter.token, 'xhr-jwt-2');
console.log('PASS  Manifest, PNGs, routes, JSON, DOM, API, hook-token, mounting, settings, copy and download');

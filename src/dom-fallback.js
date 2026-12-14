((factory) => {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./parser.js'));
  else self.__cgptMdExporter.domFallback = factory(self.__cgptMdExporter.parser);
})(parser => {
  const tag = n => (n.tagName || n.nodeName || '').toLowerCase();
  const attr = (n, key) => n.getAttribute?.(key) ?? n.attributes?.[key] ?? '';
  const children = n => Array.from(n.childNodes?.length ? n.childNodes : n.children || []);
  const classes = n => String(n.className || attr(n, 'class')).split(/\s+/);
  const has = (n, name) => n.classList?.contains?.(name) || classes(n).includes(name);
  const ignored = n => ['button', 'svg', 'style', 'script', 'noscript', 'textarea', 'select', 'input'].includes(tag(n))
    || attr(n, 'role') === 'button' || has(n, 'sr-only') || n.hidden || attr(n, 'aria-hidden') === 'true';

  function findAll(root, predicate) {
    const found = [];
    for (const child of children(root)) {
      if (ignored(child)) continue;
      if (predicate(child)) found.push(child);
      else found.push(...findAll(child, predicate));
    }
    return found;
  }

  function plain(n) {
    if (ignored(n)) return '';
    if (tag(n) === 'br') return '\n';
    const nodes = children(n);
    return nodes.length ? nodes.map(plain).join('') : n.textContent ?? n.nodeValue ?? '';
  }

  function pre(n) {
    const code = findAll(n, x => tag(x) === 'code')[0] || n.querySelector?.('code');
    const cls = [...classes(code || n), ...classes(n)].find(c => c.startsWith('language-'));
    const head = children(n).find(x => !ignored(x) && plain(x).trim());
    const label = head && head !== code && !findAll(head, x => x === code).length
      ? plain(head).trim().replace(/(?:Copy code|复制代码|Copy|复制)$/i, '').trim() : '';
    let body = plain(code || n);
    let lang = cls?.slice(9) || (code && /^[\w#+.-]+$/.test(label) ? label : '');
    if (!code) {
      body = body.replace(/^(?:Copy code|复制代码|Copy|复制)\s*\n/i, '');
      const header = body.match(/^([\w#+.-]+)(?:\s*(?:Copy code|复制代码|Copy|复制))?\r?\n/i);
      if (header && (lang === header[1] || /^(python|js|javascript|typescript|bash|sh|html|css|json|sql|java|c\+\+|rust|go|text)$/i.test(header[1]))) {
        lang = header[1];
        body = body.slice(header[0].length);
      }
    }
    return parser.fence(body, lang);
  }

  function list(n) {
    let index = Number(attr(n, 'start') || 1);
    return children(n).filter(x => tag(x) === 'li' && !ignored(x)).map(item => {
      const prefix = tag(n) === 'ol' ? index++ + '. ' : '- ';
      const body = children(item).length ? children(item).map(x =>
        ['ul', 'ol'].includes(tag(x)) ? '\n' + list(x) : convert(x)).join('') : plain(item);
      return prefix + body.trim().replace(/\n{2,}/g, '\n').replace(/\n/g, '\n' + ' '.repeat(prefix.length));
    }).join('\n');
  }

  function table(n) {
    const rows = findAll(n, x => tag(x) === 'tr').map(row =>
      children(row).filter(x => ['td', 'th'].includes(tag(x)) && !ignored(x))
        .map(cell => convert(cell).trim().replace(/\|/g, '\\|').replace(/\n+/g, '<br>')));
    const width = Math.max(0, ...rows.map(row => row.length));
    if (!width) return '';
    rows.splice(1, 0, Array(width).fill('---'));
    return rows.map(row => '| ' + row.concat(Array(width - row.length).fill('')).join(' | ') + ' |').join('\n');
  }

  const block = value => '\n\n' + value + '\n\n';
  function convert(n) {
    if (ignored(n)) return '';
    const name = tag(n);
    if (has(n, 'katex-display') || has(n, 'katex')) {
      const annotation = n.querySelector?.('annotation[encoding="application/x-tex"]') ||
        findAll(n, x => tag(x) === 'annotation' && attr(x, 'encoding') === 'application/x-tex')[0];
      if (annotation) {
        const tex = plain(annotation);
        return has(n, 'katex-display') ? block('$$' + tex + '$$') : '$' + tex + '$';
      }
    }
    switch (name) {
      case 'pre': return block(pre(n));
      case 'ul': case 'ol': return block(list(n));
      case 'table': return block(table(n));
      case 'br': return '  \n';
      case 'hr': return block('---');
      case 'img': return '![' + attr(n, 'alt') + '](' + (attr(n, 'src') || n.src || '') + ')';
      case 'code': {
        const code = plain(n);
        const ticks = '`'.repeat(Math.max(1, ...(code.match(/`+/g) || []).map(s => s.length + 1)));
        const pad = code.includes('`') ? ' ' : '';
        return ticks + pad + code + pad + ticks;
      }
    }
    const nodes = children(n);
    const body = nodes.length ? nodes.map(convert).join('') : plain(n);
    if (/^h[1-6]$/.test(name)) return block('#'.repeat(Number(name[1])) + ' ' + body.trim());
    switch (name) {
      case 'p': return block(body);
      case 'strong': case 'b': return '**' + body + '**';
      case 'em': case 'i': return '*' + body + '*';
      case 'a': return '[' + body + '](' + parser.cleanLink(attr(n, 'href') || n.href || '') + ')';
      case 'blockquote': return block(body.trim().replace(/^/gm, '> '));
      case 'div': return body ? '\n' + body + '\n' : '';
      default: return body;
    }
  }

  function extractTurnsFromDom(rootDoc, options = {}) {
    const selector = '[data-message-author-role]';
    let nodes = Array.from(rootDoc.querySelectorAll?.(selector) || []);
    if (!nodes.length) nodes = Array.from(rootDoc.querySelectorAll?.('article[data-testid^="conversation-turn-"]') || []);
    if (!nodes.length) nodes = findAll(rootDoc, n => !!attr(n, 'data-message-author-role'));
    const turns = [];
    for (const article of nodes) {
      const n = article.querySelector?.(selector) || article;
      const role = attr(n, 'data-message-author-role') || n.dataset?.messageAuthorRole ||
        attr(article, 'data-turn') || (article.querySelector?.('.markdown') ? 'assistant' : 'user');
      if (!['user', 'assistant'].includes(role) || ignored(n)) continue;
      const thinking = attr(n, 'data-message-channel') === 'commentary' || attr(n, 'data-channel') === 'commentary';
      if (thinking && options.includeReasoning !== true) continue;
      let body = convert(n).trim().replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$|\n{3,}/gm,
        match => match.startsWith('`') ? match : '\n\n');
      if (thinking && body) body = '<details><summary>思考过程</summary>\n\n' + body + '\n\n</details>';
      parser.appendTurn(turns, role, body);
    }
    return turns;
  }

  function domToMarkdown(rootDoc, options = {}) {
    const turns = extractTurnsFromDom(rootDoc, options);
    if (!turns.length) return '';
    const title = (rootDoc.title || '').replace(/\s*[-–—|]\s*ChatGPT\s*$/i, '');
    return parser.renderMarkdown({ title, turns, url: rootDoc.location?.href }, options);
  }
  return { extractTurnsFromDom, domToMarkdown };
});

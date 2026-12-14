((factory) => {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (self.__cgptMdExporter ||= {}).parser = api;
})(() => {
  const origin = 'https://chatgpt.com';

  function parseConversationId(href) {
    try {
      const url = new URL(href, origin);
      if (url.origin !== origin || /^\/share(?:\/|$)/i.test(url.pathname)) return null;
      return url.pathname.match(/\/c\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] ?? null;
    } catch { return null; }
  }

  async function getAccessToken() {
    const state = typeof self !== 'undefined' ? self.__cgptMdExporter : null;
    if (typeof state?.token === 'string' && state.token) return state.token;

    try {
      const response = await fetch(origin + '/api/auth/session', {
        credentials: 'include', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(6000)
      });
      if (response.ok) {
        const { accessToken } = await response.json();
        if (accessToken && typeof accessToken === 'string') {
          if (state) state.token = accessToken;
          return accessToken;
        }
      }
    } catch { /* /api/auth/session may 404 on chatgpt.com */ }

    if (typeof document !== 'undefined' && typeof CustomEvent !== 'undefined') {
      const captured = await new Promise(resolve => {
        if (typeof state?.token === 'string' && state.token) return resolve(state.token);
        let timer;
        const onToken = ev => {
          const token = ev?.detail;
          if (typeof token === 'string' && token) {
            document.removeEventListener('cgpt-md-exporter:token', onToken);
            clearTimeout(timer);
            if (state) state.token = token;
            resolve(token);
          }
        };
        document.addEventListener('cgpt-md-exporter:token', onToken);
        timer = setTimeout(() => {
          document.removeEventListener('cgpt-md-exporter:token', onToken);
          resolve(typeof state?.token === 'string' && state.token ? state.token : null);
        }, 1500);
        try {
          document.dispatchEvent(new CustomEvent('cgpt-md-exporter:request-token'));
        } catch { /* noop */ }
      });
      if (captured) return captured;
    }

    throw new Error('Missing session token');
  }

  async function fetchConversationJson(convId, token) {
    const state = typeof self !== 'undefined' ? self.__cgptMdExporter : null;
    const usedCached = !token && typeof state?.token === 'string' && !!state.token;
    token ||= await getAccessToken();
    const request = bearer => fetch(origin + '/backend-api/conversation/' + encodeURIComponent(convId), {
      credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { accept: 'application/json', authorization: 'Bearer ' + bearer }
    });
    let response = await request(token);
    if ((response.status === 401 || response.status === 403) && usedCached && state) {
      state.token = null;
      token = await getAccessToken();
      response = await request(token);
    }
    if (!response.ok) throw new Error('Conversation HTTP ' + response.status);
    return response.json();
  }

  function cleanLink(value) {
    try {
      const url = new URL(value);
      if (!url.searchParams.getAll('utm_source').includes('chatgpt.com')) return value;
      url.searchParams.delete('utm_source', 'chatgpt.com');
      return url.href;
    } catch { return value; }
  }

  function stripCiteMarkers(text, metadata) {
    const refs = metadata?.content_references || [];
    return text.replace(/\uE200([\s\S]*?)\uE201/g, (marker, body) => {
      const [type, ...args] = body.split('\uE202');
      if (type === 'entity') {
        try {
          const v = JSON.parse(args[0]);
          if (Array.isArray(v) && typeof v[1] === 'string') return v[1];
        } catch { /* Incomplete marker */ }
      }
      if (type === 'url') {
        const url = args.find(a => /^https?:\/\//i.test(a));
        const title = args.find(a => a && a !== url);
        if (url) return '[' + (title || cleanLink(url)) + '](' + cleanLink(url) + ')';
      }
      const ref = Array.isArray(refs) && refs.find(r => r?.matched_text === marker);
      return typeof ref?.alt === 'string' ? ref.alt : '';
    }).replace(/turn\d+[a-z_]+\d+|[\uE000-\uF8FF]/gi, '')
      .replace(/(\S) {2,}(?=\S)/g, '$1 ').replace(/ +([.,;:!?])/g, '$1');
  }

  // Clean prose only. Keep whitespace and punctuation literal in code and math.
  function cleanText(text, metadata) {
    const literal = /(^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\2[ \t]*$|`+[^`\n]+`+|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/gm;
    let result = '', start = 0;
    for (const m of text.matchAll(literal)) {
      result += stripCiteMarkers(text.slice(start, m.index), metadata) + m[0];
      start = m.index + m[0].length;
    }
    return result + stripCiteMarkers(text.slice(start), metadata);
  }

  function fence(code, language = '') {
    const ticks = '`'.repeat(Math.max(3, ...(code.match(/`+/g) || []).map(s => s.length + 1)));
    return ticks + language + '\n' + code + (code.endsWith('\n') ? '' : '\n') + ticks;
  }

  function orderedNodes(raw) {
    const map = raw.mapping || {};
    if (!raw.current_node || !map[raw.current_node]) {
      return Object.values(map).filter(n => n?.message)
        .sort((a, b) => (a.message.create_time || 0) - (b.message.create_time || 0));
    }
    const seen = new Set(), nodes = [];
    for (let id = raw.current_node; id && map[id] && !seen.has(id); id = map[id].parent) {
      seen.add(id);
      nodes.push(map[id]);
    }
    return nodes.reverse();
  }

  function appendTurn(turns, role, text) {
    if (!text.trim()) return;
    const last = turns.at(-1);
    if (last?.role === role) last.text += '\n\n' + text;
    else turns.push({ role, text });
  }

  function normalizeConversation(raw, options = {}) {
    const turns = [];
    for (const { message: m } of orderedNodes(raw)) {
      const role = m?.author?.role;
      if (!['user', 'assistant', 'tool'].includes(role) ||
          m.metadata?.is_visually_hidden_from_conversation === true) continue;
      const c = m.content || {}, type = c.content_type;
      if (['user_editable_context', 'model_editable_context'].includes(type)) continue;
      const thinking = (role === 'assistant' && m.channel === 'commentary') ||
        ['thoughts', 'reasoning_recap'].includes(type);
      if (thinking && options.includeReasoning !== true) continue;

      const parts = Array.isArray(c.parts) ? c.parts : [];
      const image = p => p?.content_type === 'image_asset_pointer';
      let text;
      if (role === 'tool') {
        if (type !== 'multimodal_text' || !parts.some(image)) continue;
        text = parts.filter(image).map(() => '_[图片]_').join('\n\n');
      } else if (type === 'code') {
        text = fence(c.text ?? parts.join(''), c.language);
      } else {
        const body = type === 'thoughts'
          ? (c.thoughts || []).flatMap(t => [t.summary, t.content])
          : parts.length ? parts : [c.text || c.summary || c.recap];
        text = body.map(p => image(p) ? '_[图片]_' : typeof p === 'string' ? p : p?.text)
          .filter(s => typeof s === 'string' && s).map(s => cleanText(s, m.metadata)).join('\n\n');
      }
      if (thinking && text.trim()) text = '<details><summary>思考过程</summary>\n\n' + text + '\n\n</details>';
      const files = role !== 'tool' && m.metadata?.attachments?.map(f => f.name).filter(Boolean);
      if (files?.length) text = '> 📎 附件：`' + files.join('`, `') + '`' + (text ? '\n\n' + text : '');
      appendTurn(turns, role === 'user' ? role : 'assistant', text);
    }
    return {
      title: raw.title || 'ChatGPT 对话', turns, exportedAt: options.exportedAt,
      url: options.url || (raw.conversation_id ? origin + '/c/' + raw.conversation_id : origin + '/')
    };
  }

  function timestamp(date) {
    const pad = n => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
      ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function renderMarkdown(normalized, options = {}) {
    const time = timestamp(options.exportedAt || normalized.exportedAt || new Date());
    const url = (options.url || normalized.url || origin + '/').split(/[?#]/)[0];
    const title = (normalized.title || 'ChatGPT 对话').replace(/[\r\n]+/g, ' ');
    const header = '# ' + title + '\n\n> 导出时间：' + time + ' | 来源：' + url;
    const sections = normalized.turns.map(t => '## ' + (t.role === 'user' ? 'User' : 'ChatGPT') + '\n\n' + t.text);
    return [header, ...sections].join('\n\n---\n\n') + '\n';
  }

  function conversationToMarkdown(raw, options) {
    return renderMarkdown(normalizeConversation(raw, options), options);
  }

  return { parseConversationId, getAccessToken, fetchConversationJson, stripCiteMarkers,
    normalizeConversation, renderMarkdown, conversationToMarkdown, appendTurn, fence, timestamp, cleanLink };
});

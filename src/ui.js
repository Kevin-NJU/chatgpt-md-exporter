(() => {
  const state = self.__cgptMdExporter;
  if (state.ensureMounted) return state.ensureMounted();
  const { parser, domFallback } = state;
  const root = document.documentElement;
  const host = document.createElement('div');
  host.id = 'cgpt-md-exporter-root';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      :host {
        all: initial; position: fixed; top: 10px; right: 140px; z-index: 2147483640;
        font: 13px/1.4 system-ui, sans-serif; color-scheme: light;
        color: light-dark(#163631,#e5f9f6);
      }
      @media (prefers-color-scheme: dark) { :host { color-scheme: dark; } }
      :host([dark]) { color-scheme: dark; }
      @media (max-width: 860px) { :host { top: 60px; right: 12px; } }
      .pill, label {
        background: light-dark(#fff,#202c2a); border: 1px solid #82969155;
        box-shadow: 0 2px 9px #0001; border-radius: 22px; white-space: nowrap;
      }
      .pill { display: flex; padding: 3px; align-items: center; }
      button { background: transparent; border: 0; padding: 6px 8px; cursor: pointer;
        border-radius: 18px; color: inherit; font: inherit; }
      button:hover { background: #859a9633; }
      #save { background: #087567; color: white; padding-inline: 12px; font-weight: 600; }
      #save:hover { background: #096258; }
      label { position: absolute; top: calc(100% + 6px); right: 0; padding: 10px 14px; }
      input { vertical-align: middle; accent-color: #087567; }
      output { position: absolute; inset: 0; border-radius: 22px; text-align: center;
        line-height: 38px; background: inherit; pointer-events: none; }
      output:empty { display: none; }
    </style>
    <div class="pill">
      <button id="save" title="Alt+Shift+M">⬇ 导出 MD</button>
      <button id="copy" aria-label="复制 Markdown" title="复制 Markdown">📋</button>
      <button id="settings" aria-label="设置" aria-expanded="false" aria-controls="panel">⚙</button>
      <output aria-live="polite"></output>
    </div>
    <label id="panel" hidden><input type="checkbox"> 含思考过程</label>`;
  const get = s => shadow.querySelector(s);
  const checkbox = get('input'), panel = get('label'), settings = get('#settings');
  const key = 'includeReasoning';
  async function loadPreference() {
    try { checkbox.checked = (await chrome.storage.local.get(key))[key] === true; }
    catch {
      try { checkbox.checked = localStorage.getItem(key) === 'true'; } catch {}
    }
  }
  const loaded = loadPreference();
  checkbox.onchange = async () => {
    const value = checkbox.checked;
    try { await chrome.storage.local.set({ [key]: value }); }
    catch {
      try { localStorage.setItem(key, String(value)); } catch { toast('设置保存失败'); }
    }
  };
  function showPanel(open) {
    panel.hidden = !open;
    settings.setAttribute('aria-expanded', String(open));
  }
  settings.onclick = () => showPanel(panel.hidden);
  document.addEventListener('pointerdown', e => {
    if (!panel.hidden && e.target !== host) showPanel(false);
  }, true);

  let timer, busy = false;
  function toast(message) {
    clearTimeout(timer);
    get('output').textContent = message;
    timer = setTimeout(() => { get('output').textContent = ''; }, 1600);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const previous = document.activeElement;
      const field = document.createElement('textarea');
      field.style.cssText = 'position:fixed;left:-10000px;top:0';
      field.value = text;
      shadow.append(field);
      try {
        field.focus();
        field.select();
        if (!document.execCommand('copy')) throw new Error('Copy failed');
      } finally {
        field.remove();
        previous?.focus?.({ preventScroll: true });
      }
    }
  }

  function download(text, date) {
    const title = text.split('\n', 1)[0].slice(2).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .trim().slice(0, 100).replace(/[. ]+$/, '') || 'ChatGPT 对话';
    const a = document.createElement('a');
    a.download = title + '-' + parser.timestamp(date).slice(0, 10) + '.md';
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    shadow.append(a);
    try { a.click(); }
    finally {
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
  }

  async function run(copyOnly) {
    if (busy) return;
    busy = true;
    showPanel(false);
    const url = location.href;
    try {
      await loaded;
      const options = { url, exportedAt: new Date(), includeReasoning: checkbox.checked };
      const id = parser.parseConversationId(url);
      let text;
      if (id) {
        try {
          const raw = await parser.fetchConversationJson(id);
          const md = parser.conversationToMarkdown(raw, options);
          if (/^## (?:User|ChatGPT)$/m.test(md)) text = md;
        } catch { /* The rendered conversation remains available offline. */ }
      }
      if (url !== location.href) return toast('对话已切换，请重试');
      text ||= domFallback.domToMarkdown(document, options);
      if (!text) return toast('未检测到对话内容');
      if (copyOnly) await copy(text);
      else download(text, options.exportedAt);
      toast(copyOnly ? '✓ 已复制' : '✓ 已导出');
    } catch { toast(copyOnly ? '复制失败' : '导出失败'); }
    finally { busy = false; }
  }
  get('#save').onclick = () => run(false);
  get('#copy').onclick = () => run(true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') showPanel(false);
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyM') {
      e.preventDefault();
      if (!e.repeat) run(false);
    }
  }, true);

  state.ensureMounted = () => {
    if (host.parentNode !== root) root.append(host);
    host.toggleAttribute('dark', root.classList.contains('dark'));
  };
  state.ensureMounted();
  new MutationObserver(state.ensureMounted).observe(root, {
    childList: true, attributes: true, attributeFilter: ['class']
  });
  window.navigation?.addEventListener('currententrychange', () => {
    showPanel(false);
    state.ensureMounted();
  });
})();

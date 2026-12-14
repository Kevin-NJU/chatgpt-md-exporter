(() => {
  if (window.__cgptMdExporterHooked) return;
  window.__cgptMdExporterHooked = true;

  let cachedToken = null;

  function emitToken(token) {
    if (typeof token !== 'string' || !token) return;
    cachedToken = token;
    try {
      document.dispatchEvent(new CustomEvent('cgpt-md-exporter:token', { detail: token }));
    } catch { /* noop */ }
  }

  function extractBearer(headers) {
    if (!headers) return null;
    try {
      if (typeof Headers !== 'undefined' && headers instanceof Headers) {
        return headers.get('Authorization') || headers.get('authorization');
      }
      if (typeof headers.get === 'function') {
        return headers.get('Authorization') || headers.get('authorization');
      }
      if (Array.isArray(headers)) {
        for (const pair of headers) {
          if (Array.isArray(pair) && pair.length >= 2 &&
              typeof pair[0] === 'string' && pair[0].toLowerCase() === 'authorization') {
            return pair[1];
          }
        }
        return null;
      }
      if (typeof headers === 'object') {
        return headers.Authorization || headers.authorization || null;
      }
    } catch { /* noop */ }
    return null;
  }

  function inspectAuth(value) {
    if (typeof value === 'string' && value.startsWith('Bearer ')) {
      emitToken(value.slice(7).trim());
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      try {
        const auth = (init && extractBearer(init.headers)) ||
          (input && typeof input === 'object' && extractBearer(input.headers));
        inspectAuth(auth);
      } catch { /* noop */ }
      return origFetch.apply(this, arguments);
    };
  }

  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype?.setRequestHeader) {
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      try {
        if (typeof name === 'string' && name.toLowerCase() === 'authorization') {
          inspectAuth(value);
        }
      } catch { /* noop */ }
      return origSetHeader.apply(this, arguments);
    };
  }

  document.addEventListener('cgpt-md-exporter:request-token', () => {
    if (cachedToken) emitToken(cachedToken);
  });

  window.addEventListener('pageshow', () => {
    try {
      document.dispatchEvent(new CustomEvent('cgpt-md-exporter:ready'));
    } catch { /* noop */ }
  });
})();

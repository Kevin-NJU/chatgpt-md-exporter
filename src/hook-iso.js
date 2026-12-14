(() => {
  const state = (self.__cgptMdExporter = self.__cgptMdExporter || { token: null });
  if (state.__hookIsoInstalled) return;
  state.__hookIsoInstalled = true;

  document.addEventListener('cgpt-md-exporter:token', (ev) => {
    const token = ev?.detail;
    if (typeof token === 'string' && token) state.token = token;
  });

  document.addEventListener('cgpt-md-exporter:ready', () => {
    state.ensureMounted?.();
  });
})();

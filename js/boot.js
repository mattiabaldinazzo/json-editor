// Applica il tema prima del primo disegno della pagina, per evitare lampi di colore.
(function () {
  var theme = 'auto';
  try { theme = (JSON.parse(localStorage.getItem('json-editor.settings') || '{}').theme) || 'auto'; } catch (e) { /* ignora */ }
  if (theme === 'auto') theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
})();

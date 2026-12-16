// Applica il tema prima del primo disegno della pagina, per evitare lampi di colore.
(function () {
  var theme = 'light';
  try {
    var s = JSON.parse(localStorage.getItem('json-editor.settings') || '{}');
    theme = s.theme || 'light';
    if ((!s.v || s.v < 2) && theme === 'auto') theme = 'light';
  } catch (e) { /* ignora */ }
  if (theme === 'auto') theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
})();

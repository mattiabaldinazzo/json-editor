// Avvio dell'applicazione: impostazioni, Monaco, pannelli, barra superiore, scorciatoie, condivisione.
import { t, setLang, getLang, detectLang } from './i18n.js';
import { icon } from './icons.js';
import { Pane } from './pane.js';
import { DiffView } from './diff.js';
import { tryParse, stringify, getAt, pathToString } from './jsonparse.js';
import { formatText, minifyText, deepParseText, sortKeysText, stringifyText, unescapeText, indentUnit } from './ops.js';
import { IMPORT_ACCEPT, EXPORT_FORMATS, exportValue } from './convert.js';
import { runQuery } from './path.js';
import { SAMPLE } from './sample.js';
import { Tour, tourDone } from './tour.js';

const DEFAULTS = { v: 2, lang: 'auto', theme: 'light', fontSize: 14, indent: '2', jsonc: false, deepOnFormat: false, wrap: false, minimap: false, dual: true, sync: false, split: 50 };
const KEY = 'json-editor.settings';

function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* ignora */ }
  // Versione 1: il tema predefinito era "automatico". Ora si parte dal tema chiaro.
  if (!s.v || s.v < 2) { if (!s.theme || s.theme === 'auto') s.theme = 'light'; s.v = 2; }
  return Object.assign({}, DEFAULTS, s);
}

const ERR_EN = {
  'Commento non chiuso': 'Unclosed comment', 'Stringa non chiusa': 'Unclosed string',
  'Carattere di controllo non ammesso nella stringa': 'Control character not allowed in string',
  'Sequenza di escape non valida': 'Invalid escape sequence', 'Attesa una chiave tra virgolette': 'Expected a quoted key',
  'Attesi i due punti ":"': 'Expected ":"', 'Attesa "," oppure "}"': 'Expected "," or "}"', 'Attesa "," oppure "]"': 'Expected "," or "]"',
  'Fine del testo inattesa': 'Unexpected end of text', 'Valore non valido': 'Invalid value',
  'Testo in eccesso dopo il valore JSON': 'Extra text after the JSON value', 'Documento vuoto': 'Empty document',
};

const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

class App {
  constructor() {
    this.settings = loadSettings();
    setLang(this.settings.lang === 'auto' ? detectLang() : this.settings.lang);
    this.settings.lang = getLang();
    this.comparing = false;
  }

  saveSettings() {
    const s = Object.assign({}, this.settings);
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignora */ }
  }

  errText(m) { return escH(getLang() === 'en' ? (ERR_EN[m] || m) : m); }

  // ---------- tema ----------
  resolvedTheme() {
    if (this.settings.theme !== 'auto') return this.settings.theme;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  applyTheme() {
    const th = this.resolvedTheme();
    document.documentElement.dataset.theme = th;
    if (this.monaco) this.monaco.editor.setTheme(th === 'dark' ? 'je-dark' : 'je-light');
    const b = document.querySelector('[data-app=theme]');
    if (b) { b.innerHTML = icon(th === 'dark' ? 'sun' : 'moon'); b.title = th === 'dark' ? t('themeLight') : t('themeDark'); }
  }

  defineThemes(monaco) {
    monaco.editor.defineTheme('je-light', {
      base: 'vs', inherit: true,
      rules: [
        { token: 'string.key.json', foreground: '7c3aed' }, { token: 'string.value.json', foreground: '0f766e' },
        { token: 'number', foreground: 'c2410c' }, { token: 'keyword.json', foreground: '2563eb' },
      ],
      colors: { 'editor.background': '#fffdfa', 'editorLineNumber.foreground': '#b3aca2', 'editorLineNumber.activeForeground': '#0f766e', 'editor.lineHighlightBackground': '#f3efe8', 'editorGutter.background': '#fffdfa', 'editorIndentGuide.background1': '#ece7df' },
    });
    monaco.editor.defineTheme('je-dark', {
      base: 'vs-dark', inherit: true,
      rules: [
        { token: 'string.key.json', foreground: 'c4b5fd' }, { token: 'string.value.json', foreground: '5eead4' },
        { token: 'number', foreground: 'fdba74' }, { token: 'keyword.json', foreground: '93c5fd' },
      ],
      colors: { 'editor.background': '#14171c', 'editorLineNumber.foreground': '#4b5563', 'editorLineNumber.activeForeground': '#2dd4bf', 'editor.lineHighlightBackground': '#1b2027', 'editorGutter.background': '#14171c', 'editorIndentGuide.background1': '#232a33' },
    });
  }

  applyJsonDiagnostics() {
    const s = this.settings;
    this.monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
      validate: true, allowComments: s.jsonc, trailingCommas: s.jsonc ? 'ignore' : 'error',
      enableSchemaRequest: false, schemas: [], comments: s.jsonc ? 'ignore' : 'error',
    });
  }

  // ---------- avvio ----------
  async start() {
    this.applyTheme();
    this.buildShell();
    this.monaco = await loadMonaco(getLang());
    this.defineThemes(this.monaco);
    this.applyJsonDiagnostics();
    this.applyTheme();
    this.left = new Pane(this, 'left', document.getElementById('pane-left'));
    this.right = new Pane(this, 'right', document.getElementById('pane-right'));
    this.active = null;
    this.setActive(this.left);
    this.bindSplitter();
    this.applyLayout();
    this.diff = new DiffView(document.getElementById('diff'), this);
    const fromHash = await this.loadFromHash();
    if (!fromHash) this.left.setText(SAMPLE, false);
    this.left.updateStatus();
    this.right.updateStatus();
    this.updatePaneDots();
    this.bindKeys();
    window.addEventListener('hashchange', () => this.loadFromHash());
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme());
    document.body.classList.remove('loading');
    this.registerSW();
    this.tour = new Tour(this);
    // Alla prima apertura parte il tour, ma non se la pagina arriva da un link condiviso
    if (!tourDone() && !fromHash) setTimeout(() => this.tour.start(), 400);
  }

  buildShell() {
    const bar = document.getElementById('appbar');
    bar.innerHTML = `
      <div class="brand">${logo()}<span>${t('appTitle')}</span></div>
      <div class="privacy" title="${t('privacyLong')}">${icon('shield', 16)}<span>${t('privacy')}</span></div>
      <div class="mswitch" role="tablist" aria-label="${t('panes')}">
        <button data-mp="left" role="tab"><span class="mdot"></span>${t('paneLeft')}</button>
        <button data-mp="right" role="tab"><span class="mdot"></span>${t('paneRight')}</button>
      </div>
      <span class="grow"></span>
      <button class="ib more-btn" data-more title="${t('menu')}" aria-haspopup="true">${icon('more')}</button>
      <div class="appbar-tools">
        <button class="ib" data-app="layout"></button>
        <button class="ib" data-app="swap" title="${t('swap')}">${icon('swap')}</button>
        <button class="ib toggle" data-app="sync" title="${t('sync')}">${icon('link')}</button>
        <button class="ib toggle" data-app="compare" title="${t('compare')}">${icon('diff')}</button>
        <span class="sep"></span>
        <button class="ib" data-app="share" title="${t('share')}">${icon('share')}</button>
        <button class="ib" data-app="keys" title="${t('shortcuts')}">${icon('keyboard')}</button>
        <button class="ib" data-app="tour" title="${t('tour')}">${icon('help')}</button>
        <button class="ib" data-app="theme"></button>
        <button class="ib" data-app="settings" title="${t('settings')}">${icon('gear')}</button>
      </div>`;
    const act = {
      layout: () => { this.settings.dual = !this.settings.dual; if (!this.settings.dual && this.comparing) this.toggleCompare(false); this.saveSettings(); this.applyLayout(); },
      swap: () => this.swapPanes(),
      sync: () => { this.settings.sync = !this.settings.sync; this.saveSettings(); this.applyLayout(); if (this.settings.sync) this.syncRight(); },
      compare: () => this.toggleCompare(!this.comparing),
      share: () => this.share(),
      keys: () => this.showShortcuts(),
      tour: () => this.tour.start(),
      theme: () => { this.settings.theme = this.resolvedTheme() === 'dark' ? 'light' : 'dark'; this.saveSettings(); this.applyTheme(); },
      settings: () => this.showSettings(),
    };
    bar.querySelectorAll('[data-app]').forEach(b => { b.onclick = () => act[b.dataset.app](); });
    this.actions = act;
    // Telefono: un pannello alla volta, scelto dal selettore in alto
    bar.querySelectorAll('[data-mp]').forEach(b => { b.onclick = () => this.setMobilePane(b.dataset.mp); });
    bar.querySelector('[data-more]').onclick = e => { e.stopPropagation(); this.toggleMoreMenu(); };
    this.mq = matchMedia('(max-width: 760px)');
    this.mq.addEventListener('change', () => this.applyLayout());
    this.mobilePane = 'left';
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = IMPORT_ACCEPT;
    this.fileInput.hidden = true;
    document.body.appendChild(this.fileInput);
    this.fileInput.onchange = () => {
      const f = this.fileInput.files[0];
      if (f && this.fileTarget) this.fileTarget.loadFile(f);
      this.fileInput.value = '';
    };
  }

  isMobile() { return !!this.mq && this.mq.matches; }

  // Mostra un solo pannello sugli schermi stretti
  setMobilePane(id) {
    this.mobilePane = id === 'right' && this.settings.dual ? 'right' : 'left';
    const panes = document.getElementById('panes');
    panes.classList.toggle('show-right', this.mobilePane === 'right');
    document.querySelectorAll('[data-mp]').forEach(b => {
      b.classList.toggle('on', b.dataset.mp === this.mobilePane);
      b.setAttribute('aria-selected', b.dataset.mp === this.mobilePane);
    });
    const p = this.mobilePane === 'right' ? this.right : this.left;
    if (p) { this.setActive(p); requestAnimationFrame(() => { p.layout(); if (p.view !== 'editor') p.renderView(); }); }
  }

  // Indicatore sul selettore: il pannello contiene dati
  updatePaneDots() {
    for (const p of [this.left, this.right]) {
      const b = document.querySelector(`[data-mp="${p?.id}"] .mdot`);
      if (b) b.classList.toggle('full', !!p.getText().trim());
    }
  }

  toggleMoreMenu(force) {
    let menu = document.getElementById('more-menu');
    const open = force !== undefined ? force : !menu;
    if (menu) { menu.remove(); document.removeEventListener('click', this.closeMore, true); }
    if (!open) return;
    const s = this.settings;
    const dark = this.resolvedTheme() === 'dark';
    const items = [
      s.dual && ['swap', 'swap', t('swap')],
      s.dual && ['sync', 'link', t('syncShort'), s.sync],
      ['compare', 'diff', t('compare'), this.comparing],
      ['share', 'share', t('share')],
      ['theme', dark ? 'sun' : 'moon', dark ? t('themeLight') : t('themeDark')],
      ['tour', 'help', t('tour')],
      ['settings', 'gear', t('settings')],
    ].filter(Boolean);
    menu = document.createElement('div');
    menu.id = 'more-menu';
    menu.className = 'more-menu';
    menu.innerHTML = items.map(([a, ic, label, on]) => `<button data-a="${a}"${on ? ' class="on"' : ''}>${icon(ic)}<span>${label}</span></button>`).join('');
    document.body.appendChild(menu);
    menu.querySelectorAll('[data-a]').forEach(b => { b.onclick = () => { this.toggleMoreMenu(false); this.actions[b.dataset.a](); }; });
    this.closeMore = e => { if (!e.target.closest('#more-menu') && !e.target.closest('[data-more]')) this.toggleMoreMenu(false); };
    document.addEventListener('click', this.closeMore, true);
  }

  applyLayout() {
    const dual = this.settings.dual;
    const mobile = this.isMobile();
    document.body.classList.toggle('mobile', mobile);
    document.querySelector('.mswitch').hidden = !dual;
    if (mobile) this.setMobilePane(this.mobilePane);
    for (const p of [this.left, this.right]) p?.editor.updateOptions({ lineNumbersMinChars: mobile ? 2 : 5, glyphMargin: false, folding: true, scrollbar: { verticalScrollbarSize: mobile ? 6 : 14, horizontalScrollbarSize: mobile ? 6 : 12 } });
    document.getElementById('panes').classList.toggle('single', !dual);
    const lb = document.querySelector('[data-app=layout]');
    lb.innerHTML = icon(dual ? 'single' : 'split');
    lb.title = dual ? t('layoutSingle') : t('layoutDual');
    document.querySelector('[data-app=swap]').hidden = !dual;
    document.querySelector('[data-app=sync]').hidden = !dual;
    document.querySelector('[data-app=sync]').classList.toggle('on', this.settings.sync);
    document.querySelector('[data-app=compare]').classList.toggle('on', this.comparing);
    document.getElementById('panes').style.setProperty('--split', this.settings.split);
    if (!dual && this.active === this.right) this.setActive(this.left);
    this.left?.updateApplyButton();
    this.right?.updateApplyButton();
    requestAnimationFrame(() => { this.left?.layout(); this.right?.layout(); });
  }

  // Divisore tra i pannelli: trascinamento, frecce da tastiera, doppio clic per 50/50.
  bindSplitter() {
    const sp = document.getElementById('splitter');
    const panes = document.getElementById('panes');
    sp.title = t('splitter');
    const set = v => {
      this.settings.split = Math.round(Math.min(85, Math.max(15, v)) * 10) / 10;
      panes.style.setProperty('--split', this.settings.split);
    };
    sp.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      sp.setPointerCapture(e.pointerId);
      sp.classList.add('dragging');
      document.body.classList.add('resizing');
      const r = panes.getBoundingClientRect();
      const move = ev => set(((ev.clientX - r.left) / r.width) * 100);
      const up = () => {
        sp.removeEventListener('pointermove', move);
        sp.removeEventListener('pointerup', up);
        sp.removeEventListener('pointercancel', up);
        sp.classList.remove('dragging');
        document.body.classList.remove('resizing');
        this.saveSettings();
      };
      sp.addEventListener('pointermove', move);
      sp.addEventListener('pointerup', up);
      sp.addEventListener('pointercancel', up);
    });
    sp.addEventListener('dblclick', () => { set(50); this.saveSettings(); });
    sp.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      set(this.settings.split + (e.key === 'ArrowLeft' ? -2 : 2));
      this.saveSettings();
    });
  }

  setActive(p) {
    if (this.active === p) return;
    this.active = p;
    for (const x of [this.left, this.right]) x?.el.classList.toggle('active', x === p);
  }

  swapPanes() {
    const a = this.left.getText(), b = this.right.getText();
    this.left.setText(b);
    this.right.setText(a);
  }

  filterTarget(p) {
    if (!this.settings.dual) return p;
    if (this.settings.sync && p === this.left) return p;
    return p === this.left ? this.right : this.left;
  }

  // Dopo Applica: sul telefono mostra il pannello che ha ricevuto il risultato
  afterApply(target) {
    if (this.isMobile() && target.id !== this.mobilePane) this.setMobilePane(target.id);
  }

  onPaneChanged(p) {
    this.updatePaneDots();
    if (p === this.left && this.settings.sync && this.settings.dual && !this.comparing) this.syncRight();
  }

  syncRight() {
    const st = this.left.state();
    if (st.ok) this.right.setText(stringify(st.value, indentUnit(this.settings)), false);
  }

  toggleCompare(on) {
    if (on && !this.settings.dual) { this.settings.dual = true; this.saveSettings(); this.applyLayout(); this.toast(t('diffNeedsDual')); }
    this.comparing = on;
    document.getElementById('panes').hidden = on;
    document.getElementById('diff').hidden = !on;
    if (on) this.diff.open(this.left.model, this.right.model);
    else this.diff.close();
    this.applyLayout();
  }

  // ---------- strumenti ----------
  runTool(pane, tool) {
    const s = this.settings;
    const text = pane.getText();
    const tx = fn => {
      try { pane.setText(fn(text, s)); }
      catch (e) {
        if (e.message === 'notString') this.toast(t('errNotString'), 'err');
        else this.toast(t('invalid') + (e.line ? ` (${t('line')} ${e.line}, ${t('col')} ${e.col})` : '') + ': ' + this.errText(e.message), 'err');
      }
    };
    switch (tool) {
      case 'open': this.fileTarget = pane; this.fileInput.click(); break;
      case 'export': this.showExport(pane); break;
      case 'copy': this.copy(text); break;
      case 'clear': pane.setText(''); break;
      case 'format':
        if (s.jsonc && /\/[/*]/.test(text) && pane.view === 'editor') {
          pane.editor.getAction('editor.action.formatDocument').run();
        } else tx(formatText);
        break;
      case 'minify': tx(minifyText); break;
      case 'deepParse': tx(deepParseText); break;
      case 'sortKeys': tx(sortKeysText); break;
      case 'stringify': tx(stringifyText); break;
      case 'unescape': tx(unescapeText); break;
      case 'undo': pane.model.undo(); break;
      case 'redo': pane.model.redo(); break;
    }
  }

  // ---------- notifiche e finestre ----------
  toast(msg, kind = 'ok') {
    const box = document.getElementById('toasts');
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.classList.add('out'), kind === 'err' ? 5000 : 2600);
    setTimeout(() => el.remove(), kind === 'err' ? 5400 : 3000);
  }

  async copy(text) {
    try { await navigator.clipboard.writeText(text); this.toast(t('copied')); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      this.toast(ok ? t('copied') : t('copyFail'), ok ? 'ok' : 'err');
    }
  }

  modal(title, bodyHtml, wide) {
    const root = document.getElementById('modal');
    root.innerHTML = `<div class="modal-back"></div><div class="modal-card${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><div class="modal-head"><h2>${title}</h2><button class="ib" data-close title="${t('close')}">${icon('close')}</button></div><div class="modal-body">${bodyHtml}</div></div>`;
    root.hidden = false;
    const close = () => { root.hidden = true; root.innerHTML = ''; document.removeEventListener('keydown', esc, true); };
    const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', esc, true);
    root.querySelector('.modal-back').onclick = close;
    root.querySelector('[data-close]').onclick = close;
    return { root: root.querySelector('.modal-body'), close };
  }

  showSettings() {
    const s = this.settings;
    const sel = (name, opts, val) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${v}"${String(v) === String(val) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    const chk = (name, label) => `<label class="chk"><input type="checkbox" name="${name}"${s[name] ? ' checked' : ''}> ${label}</label>`;
    const { root } = this.modal(t('settings'), `
      <div class="form">
        <label>${t('settingTheme')}</label>${sel('theme', [['auto', t('settingThemeAuto')], ['light', t('themeLight')], ['dark', t('themeDark')]], s.theme)}
        <label>${t('settingLang')}</label>${sel('lang', [['it', 'Italiano'], ['en', 'English']], s.lang)}
        <label>${t('settingFont')}</label>${sel('fontSize', [12, 13, 14, 15, 16, 17, 18].map(n => [n, n + ' px']), s.fontSize)}
        <label>${t('settingIndent')}</label>${sel('indent', [['2', '2 ' + t('spaces')], ['4', '4 ' + t('spaces')], ['tab', t('settingIndentTab')]], s.indent)}
      </div>
      <div class="checks">${chk('jsonc', t('settingJsonc'))}${chk('deepOnFormat', t('settingDeep'))}${chk('wrap', t('settingWrap'))}${chk('minimap', t('settingMinimap'))}</div>
      <p class="hint">${t('privacyLong')}</p>`);
    root.querySelectorAll('select, input').forEach(el => {
      el.onchange = () => {
        const k = el.name;
        const v = el.type === 'checkbox' ? el.checked : el.value;
        const old = s[k];
        s[k] = k === 'fontSize' ? Number(v) : v;
        this.saveSettings();
        if (k === 'lang' && old !== v) { location.reload(); return; }
        this.applySettings(k);
      };
    });
  }

  applySettings(k) {
    const s = this.settings;
    if (k === 'theme') { this.applyTheme(); return; }
    if (k === 'jsonc') this.applyJsonDiagnostics();
    for (const p of [this.left, this.right]) {
      p.editor.updateOptions({ fontSize: s.fontSize, wordWrap: s.wrap ? 'on' : 'off', minimap: { enabled: s.minimap } });
      p.applyModelOptions();
      if (k === 'fontSize' || k === 'jsonc') p.refreshAll();
    }
    document.documentElement.style.setProperty('--fs', s.fontSize + 'px');
  }

  showShortcuts() {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
    const k = (...keys) => keys.map(x => `<kbd>${x}</kbd>`).join('+');
    const rows = [
      [t('scGlobal'), [
        [t('scOpen'), k(mod, 'O')], [t('scSave'), k(mod, 'S')], [t('scCompare'), k(mod, 'Shift', 'D')],
        [t('scSwitchPane'), k('Alt', '←') + ' ' + k('Alt', '→')], [t('scView'), k('Alt', '1') + ' … ' + k('Alt', '5')],
      ]],
      [t('scEditor'), [
        [t('scFormat'), k('Shift', 'Alt', 'F')], [t('scMinify'), k(mod, 'Shift', 'M')], [t('scFilter'), k(mod, 'Enter')],
        [t('scFind'), k(mod, 'F')], [t('scReplace'), k(mod, 'H')], [t('scUndo'), k(mod, 'Z')], [t('scRedo'), k(mod, 'Shift', 'Z')],
        [t('scFold'), k(mod, 'Shift', '[') + ' ' + k(mod, 'Shift', ']')], [t('scPalette'), k('F1')],
      ]],
    ];
    this.modal(t('shortcuts'), rows.map(([h, list]) => `<h3>${h}</h3><table class="keys">${list.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`).join(''));
  }

  showExport(pane) {
    const st = pane.state();
    if (!st.ok) { this.toast(t('invalidForView'), 'err'); return; }
    const expr = pane.pathIn.value.trim();
    let filtered;
    if (expr) { try { const r = runQuery(st.value, expr); if (r.count) filtered = r.value; } catch { /* filtro non valido */ } }
    const sel = pane.selectedPath && pane.selectedPath.length ? pane.selectedPath : null;
    const { root, close } = this.modal(t('exportTitle'), `
      <div class="form">
        <label>${t('exportFormat')}</label><select name="fmt">${EXPORT_FORMATS.map(f => `<option value="${f.id}">${f.label === 'exportMinified' ? t('exportMinified') : f.label}</option>`).join('')}</select>
        <label>${t('exportSource')}</label><select name="src"><option value="all">${t('exportAll')}</option>${filtered !== undefined ? `<option value="filter">${t('exportFilter')}: ${escH(expr)}</option>` : ''}${sel ? `<option value="sel">${t('exportSelected')}: ${escH(pathToString(sel))}</option>` : ''}</select>
        <label data-for="csv">${t('exportDelimiter')}</label><select name="delim" data-for="csv"><option value=",">,</option><option value=";">;</option><option value="&#9;">Tab</option></select>
        <label data-for="sql">${t('exportTable')}</label><input name="table" value="dati" data-for="sql">
        <label data-for="xml">${t('exportRoot')}</label><input name="root" value="root" data-for="xml">
      </div>
      <pre class="export-preview"></pre>
      <div class="modal-actions"><button class="btn" data-x="copy">${icon('copy', 16)} ${t('copy')}</button><button class="btn primary" data-x="dl">${icon('download', 16)} ${t('download')}</button></div>`, true);
    const q = n => root.querySelector(`[name=${n}]`);
    const pre = root.querySelector('.export-preview');
    const build = () => {
      const fmt = q('fmt').value;
      const src = q('src').value;
      const value = src === 'filter' ? filtered : src === 'sel' ? getAt(st.value, sel) : st.value;
      return { fmt, out: exportValue(value, fmt, { indent: indentUnit(this.settings), delimiter: q('delim').value, table: q('table').value, root: q('root').value }) };
    };
    const refresh = () => {
      const fmt = q('fmt').value;
      root.querySelectorAll('[data-for]').forEach(el => { el.hidden = el.dataset.for !== fmt; });
      root.querySelector('[data-x=copy]').hidden = fmt === 'xlsx';
      try {
        const { out } = build();
        pre.textContent = typeof out === 'string' ? (out.length > 4000 ? out.slice(0, 4000) + '\n…' : out) : 'Excel (.xlsx) · ' + Math.round(out.size / 1024) + ' KB';
        pre.classList.remove('err');
      } catch (e) { pre.textContent = e.message; pre.classList.add('err'); }
    };
    root.querySelectorAll('select, input').forEach(el => { el.oninput = refresh; el.onchange = refresh; });
    refresh();
    root.querySelector('[data-x=copy]').onclick = () => { try { this.copy(build().out); close(); } catch (e) { this.toast(e.message, 'err'); } };
    root.querySelector('[data-x=dl]').onclick = () => {
      try {
        const { fmt, out } = build();
        const f = EXPORT_FORMATS.find(x => x.id === fmt);
        const blob = out instanceof Blob ? out : new Blob([fmt === 'csv' ? '﻿' + out : out], { type: f.mime + ';charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'dati.' + f.ext;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        close();
      } catch (e) { this.toast(e.message, 'err'); }
    };
  }

  // ---------- condivisione via frammento URL (non inviato al server) ----------
  async share() {
    const pane = this.active || this.left;
    const st = pane.state();
    const text = st.ok ? stringify(st.value, 0) : pane.getText();
    if (!text.trim()) return;
    const bytes = new TextEncoder().encode(text);
    const comp = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    let bin = '';
    for (let i = 0; i < comp.length; i += 0x8000) bin += String.fromCharCode.apply(null, comp.subarray(i, i + 0x8000));
    const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const plain = '#json=' + encodeURIComponent(text);
    const hash = plain.length <= b64.length + 1 ? plain : '#' + b64;
    const url = location.origin + location.pathname + hash;
    const { root } = this.modal(t('shareTitle'), `
      <p class="hint">${t('shareInfo')}</p>
      ${url.length > 8000 ? `<p class="hint warn">${t('shareLong', { n: url.length.toLocaleString() })}</p>` : ''}
      <textarea class="share-url" readonly rows="4">${escH(url)}</textarea>
      <div class="modal-actions"><button class="btn primary" data-x="copy">${icon('copy', 16)} ${t('shareCopy')}</button></div>`);
    root.querySelector('textarea').select();
    root.querySelector('[data-x=copy]').onclick = () => this.copy(url);
  }

  async loadFromHash() {
    const h = location.hash;
    if (!h || h.length < 2) return false;
    let text = null;
    try {
      if (h.startsWith('#json=')) text = decodeURIComponent(h.slice(6));
      else {
        const b64 = h.slice(1).replace(/-/g, '+').replace(/_/g, '/');
        const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
        const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
        const out = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
        text = new TextDecoder().decode(out);
      }
    } catch { return false; }
    history.replaceState(null, '', location.pathname + location.search);
    const r = tryParse(text, {});
    if (!r.ok) return false;
    this.left.setText(stringify(r.value, indentUnit(this.settings)));
    this.toast(t('loadedFromLink'));
    return true;
  }

  // ---------- tastiera ----------
  bindKeys() {
    window.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      const p = this.active || this.left;
      const k = e.key.toLowerCase();
      let hit = true;
      if (mod && !e.shiftKey && !e.altKey && k === 's') this.showExport(p);
      else if (mod && !e.shiftKey && !e.altKey && k === 'o') { this.fileTarget = p; this.fileInput.click(); }
      else if (mod && e.shiftKey && k === 'd') this.toggleCompare(!this.comparing);
      else if (mod && e.shiftKey && k === 'm') this.runTool(p, 'minify');
      else if (e.shiftKey && e.altKey && (e.code === 'KeyF')) this.runTool(p, 'format');
      else if (mod && k === 'enter' && document.activeElement !== p.pathIn) p.applyFilter();
      else if (e.altKey && !mod && /^Digit[1-5]$/.test(e.code)) p.setView(['editor', 'tree', 'table', 'graph', 'timeline'][+e.code.slice(5) - 1]);
      else if (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.settings.dual && !this.comparing) {
        const np = e.key === 'ArrowLeft' ? this.left : this.right;
        this.setActive(np);
        if (np.view === 'editor') np.editor.focus();
      } else hit = false;
      if (hit) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => e.preventDefault());
  }

  registerSW() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      // Se una versione nuova prende il controllo, avvisa: il contenuto aperto non viene toccato.
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) this.toast(t('updateReady')); });
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }
}

function logo() {
  return `<svg class="logo" width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="var(--accent)"/><path d="M12 8h-1.5A2.5 2.5 0 0 0 8 10.5v3L6 16l2 2.5v3A2.5 2.5 0 0 0 10.5 24H12M20 8h1.5a2.5 2.5 0 0 1 2.5 2.5v3l2 2.5-2 2.5v3a2.5 2.5 0 0 1-2.5 2.5H20" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16" cy="16" r="1.8" fill="#fff"/></svg>`;
}

// Carica Monaco (formato AMD) dalla cartella vendor, senza richieste esterne.
function loadMonaco(lang) {
  return new Promise((resolve, reject) => {
    const loader = document.createElement('script');
    loader.src = 'vendor/monaco/vs/loader.js';
    loader.onerror = reject;
    loader.onload = () => {
      const req = window.require;
      req.config({ paths: { vs: new URL('vendor/monaco/vs', location.href).href } });
      const main = () => req(['vs/editor/editor.main'], () => resolve(window.monaco), reject);
      // I testi italiani dell'editor vanno caricati prima del modulo principale.
      if (lang === 'it') req(['vs/nls.messages.it'], main, main);
      else main();
    };
    document.head.appendChild(loader);
  });
}

// Sui dispositivi touch Monaco annulla un suo timer dei gesti e lo segnala come errore "Canceled": e innocuo.
window.addEventListener('error', e => { if (e.error && e.error.name === 'Canceled') e.preventDefault(); });
window.addEventListener('unhandledrejection', e => { if (e.reason && e.reason.name === 'Canceled') e.preventDefault(); });

const app = new App();
document.documentElement.style.setProperty('--fs', app.settings.fontSize + 'px');
app.start().catch(err => {
  console.error(err);
  document.body.classList.remove('loading');
  document.getElementById('panes').innerHTML = `<p class="fatal">Errore di avvio: ${escH(err && err.message || err)}</p>`;
});
window.__app = app;

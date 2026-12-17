// Un pannello: editor Monaco, viste alternative, barra del percorso, stato.
import { tryParse, parse, stringify, pathToString, pathAtOffset, astNodeAt, countNodes } from './jsonparse.js';
import { indentUnit } from './ops.js';
import { runQuery, parseSimplePath } from './path.js';
import { importFile } from './convert.js';
import { TreeView } from './tree.js';
import { TableView } from './table.js';
import { GraphView } from './graph.js';
import { TimelineView } from './timeline.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const VIEWS = [
  { id: 'editor', icon: 'editor', label: 'viewEditor' },
  { id: 'tree', icon: 'tree', label: 'viewTree' },
  { id: 'table', icon: 'table', label: 'viewTable' },
  { id: 'graph', icon: 'graph', label: 'viewGraph' },
  { id: 'timeline', icon: 'timeline', label: 'viewTimeline' },
];
const VIEW_CLASSES = { tree: TreeView, table: TableView, graph: GraphView, timeline: TimelineView };

export const TOOLS = [
  ['open', 'open'], ['export', 'download'], ['copy', 'copy'], ['clear', 'trash'], '|',
  ['format', 'format'], ['minify', 'minify'], ['deepParse', 'layers'], ['sortKeys', 'sort'], ['stringify', 'quote'], ['unescape', 'unescape'], '|',
  ['undo', 'undo'], ['redo', 'redo'],
];

function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

export class Pane {
  constructor(app, id, host) {
    this.app = app;
    this.id = id;
    this.view = 'editor';
    this.views = {};
    this.cache = { version: -1 };
    this.selectedPath = null;
    host.innerHTML = `
      <section class="pane" data-pane="${id}">
        <header class="pane-head">
          <nav class="seg">${VIEWS.map(v => `<button data-view="${v.id}" title="${t(v.label)}">${icon(v.icon, 16)}<span>${t(v.label)}</span></button>`).join('')}</nav>
          <div class="tools">${TOOLS.map(x => x === '|' ? '<span class="sep"></span>' : `<button class="ib" data-tool="${x[0]}" title="${t(x[0])}">${icon(x[1])}</button>`).join('')}</div>
        </header>
        <div class="pathbar">
          ${icon('filter', 16)}
          <input class="path-in" spellcheck="false" placeholder="${t('pathPlaceholder')}">
          <button class="btn sm path-go" title="${t('filterHint')}">${icon('play', 12)} ${t('apply')}</button>
        </div>
        <div class="pane-body">
          <div class="editor-host"></div>
          <div class="view-host" hidden></div>
          <div class="drop-hint">${t('dropHere')}</div>
        </div>
        <footer class="pane-status"><span class="st-main"></span><button class="st-path" hidden title="${t('pathUse')}"></button><span class="st-side"></span></footer>
      </section>`;
    this.el = host.querySelector('.pane');
    this.editorHost = this.el.querySelector('.editor-host');
    this.viewHost = this.el.querySelector('.view-host');
    this.pathIn = this.el.querySelector('.path-in');
    this.stMain = this.el.querySelector('.st-main');
    this.stSide = this.el.querySelector('.st-side');
    this.stPath = this.el.querySelector('.st-path');
    this.goBtn = this.el.querySelector('.path-go');
    this.createEditor();
    this.bind();
    this.setView('editor');
  }

  createEditor() {
    const monaco = this.app.monaco;
    const s = this.app.settings;
    this.model = monaco.editor.createModel('', 'json', monaco.Uri.parse(`inmemory://pane/${this.id}.json`));
    this.applyModelOptions();
    this.editor = monaco.editor.create(this.editorHost, {
      model: this.model,
      automaticLayout: true,
      fontSize: s.fontSize,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono').trim(),
      minimap: { enabled: s.minimap },
      wordWrap: s.wrap ? 'on' : 'off',
      scrollBeyondLastLine: false,
      renderLineHighlight: 'all',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: 'active', indentation: true },
      folding: true,
      showFoldingControls: 'always',
      stickyScroll: { enabled: true },
      fixedOverflowWidgets: true,
      formatOnPaste: false,
      tabSize: s.indent === 'tab' ? 4 : Number(s.indent),
      insertSpaces: s.indent !== 'tab',
      padding: { top: 8 },
      // Niente copia automatica della selezione negli appunti (comportamento Linux di Monaco)
      selectionClipboard: false,
    });
    this.editor.onDidFocusEditorText(() => this.app.setActive(this));
    this.model.onDidChangeContent(() => this.onContent());
    let ct;
    this.editor.onDidChangeCursorPosition(() => {
      clearTimeout(ct);
      ct = setTimeout(() => this.trackCursor(), 150);
    });
  }

  applyModelOptions() {
    const s = this.app.settings;
    this.model.updateOptions({ tabSize: s.indent === 'tab' ? 4 : Number(s.indent), insertSpaces: s.indent !== 'tab' });
  }

  bind() {
    this.el.addEventListener('pointerdown', () => this.app.setActive(this), true);
    this.el.querySelectorAll('[data-view]').forEach(b => { b.onclick = () => this.setView(b.dataset.view); });
    this.el.querySelectorAll('[data-tool]').forEach(b => { b.onclick = () => this.app.runTool(this, b.dataset.tool); });
    this.goBtn.onclick = () => this.applyFilter();
    // Il percorso del nodo selezionato diventa filtro solo su richiesta.
    this.stPath.onclick = () => {
      if (!this.selectedPath) return;
      this.pathIn.value = pathToString(this.selectedPath);
      this.pathIn.focus();
    };
    this.pathIn.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.applyFilter(); }
      else if (e.key === 'Enter') { e.preventDefault(); this.revealPathFromInput(); }
    });
    const body = this.el.querySelector('.pane-body');
    let depth = 0;
    body.addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files')) { depth++; body.classList.add('dropping'); } });
    body.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) body.classList.remove('dropping'); });
    body.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    body.addEventListener('drop', e => {
      depth = 0;
      body.classList.remove('dropping');
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) { e.preventDefault(); e.stopPropagation(); this.loadFile(f); }
    }, true);
  }

  // ---------- contenuto ----------

  getText() { return this.model.getValue(); }

  setText(text, undoable = true) {
    if (text === this.model.getValue()) return;
    if (undoable) {
      this.model.pushStackElement();
      this.model.pushEditOperations([], [{ range: this.model.getFullModelRange(), text }], () => null);
      this.model.pushStackElement();
    } else this.model.setValue(text);
  }

  setValue(v) { this.setText(stringify(v, indentUnit(this.app.settings))); }

  state() {
    const ver = this.model.getAlternativeVersionId() + ':' + this.app.settings.jsonc;
    if (this.cache.version === ver) return this.cache;
    const text = this.model.getValue();
    if (!text.trim()) { this.cache = { version: ver, ok: false, empty: true }; return this.cache; }
    const r = tryParse(text, { jsonc: this.app.settings.jsonc });
    this.cache = r.ok ? { version: ver, ok: true, value: r.value, text } : { version: ver, ok: false, error: r.error, text };
    return this.cache;
  }

  ast() {
    const st = this.state();
    if (!st.ok) return null;
    if (!st.ast) {
      try { st.ast = parse(st.text, { jsonc: this.app.settings.jsonc, ast: true }); } catch { return null; }
    }
    return st.ast;
  }

  onContent() {
    clearTimeout(this.contentTimer);
    this.contentTimer = setTimeout(() => {
      this.updateStatus();
      if (this.view !== 'editor') this.renderView();
      this.app.onPaneChanged(this);
    }, 250);
  }

  updateStatus() {
    const st = this.state();
    const size = new Blob([this.model.getValue()]).size;
    this.stMain.className = 'st-main';
    if (st.empty) { this.stMain.innerHTML = `<span class="dot"></span>${t('empty')}`; this.stSide.textContent = ''; return; }
    if (st.ok) {
      const n = countNodes(st.value, 2000000);
      this.stMain.classList.add('ok');
      this.stMain.innerHTML = `<span class="dot"></span>${t('valid')}`;
      this.stSide.textContent = `${fmtBytes(size)} · ${n.toLocaleString()}${n >= 2000000 ? '+' : ''} ${t('nodes')}`;
    } else {
      const e = st.error;
      this.stMain.classList.add('err');
      this.stMain.innerHTML = `<span class="dot"></span><button class="link" title="${t('errorJump')}">${t('invalid')}: ${t('line')} ${e.line}, ${t('col')} ${e.col}</button> <span class="msg">${this.app.errText(e.message)}</span>`;
      this.stMain.querySelector('button').onclick = () => {
        this.setView('editor');
        const pos = this.model.getPositionAt(e.offset);
        this.editor.setPosition(pos);
        this.editor.revealPositionInCenter(pos);
        this.editor.focus();
      };
      this.stSide.textContent = fmtBytes(size);
    }
  }

  // ---------- viste ----------

  setView(id) {
    this.view = id;
    this.el.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === id));
    const isEd = id === 'editor';
    this.editorHost.hidden = !isEd;
    this.viewHost.hidden = isEd;
    if (isEd) {
      this.editor.layout();
      // La radice non va selezionata: evidenzierebbe tutto il documento
      if (this.selectedPath && this.selectedPath.length) this.revealInEditor(this.selectedPath, false);
      return;
    }
    if (!this.views[id]) {
      const el = document.createElement('div');
      el.className = 'view view-' + id;
      this.viewHost.appendChild(el);
      this.views[id] = new VIEW_CLASSES[id](el, this.viewCtx());
    }
    for (const [k, v] of Object.entries(this.views)) v.el.hidden = k !== id;
    this.renderView();
    // Il grafo parte sempre compresso: non apre da solo il percorso selezionato.
    if (this.selectedPath && this.views[id].reveal && id !== 'graph') this.views[id].reveal(this.selectedPath);
    if (this.selectedPath && this.views[id].focusPath) this.views[id].focusPath(this.selectedPath);
  }

  viewCtx() {
    return {
      settings: this.app.settings,
      lang: () => this.app.settings.lang,
      onSelectPath: p => this.selectPath(p),
      onEdit: v => this.setValue(v),
      copy: txt => this.app.copy(txt),
      revealInEditor: p => { this.selectPath(p); this.setView('editor'); },
    };
  }

  renderView() {
    const v = this.views[this.view];
    if (v) v.render(this.state());
  }

  refreshAll() {
    this.cache = { version: -1 };
    for (const k of Object.keys(this.views)) {
      this.views[k].destroy?.();
      this.views[k].el.remove();
    }
    this.views = {};
    this.setView(this.view);
    this.updateStatus();
  }

  // ---------- percorso e filtro ----------

  selectPath(p) {
    this.selectedPath = p;
    this.showPath();
  }

  // Mostra il percorso selezionato nella barra di stato, separato dal filtro.
  showPath() {
    const p = this.selectedPath;
    this.stPath.hidden = !p;
    if (p) this.stPath.textContent = pathToString(p);
  }

  // Etichetta del pulsante: indica dove finisce il risultato.
  updateApplyButton() {
    const target = this.app.filterTarget(this);
    let label;
    if (target === this) label = `${icon('play', 12)} ${t('apply')}`;
    else label = this.id === 'left' ? `${t('apply')} \u2192` : `\u2190 ${t('apply')}`;
    this.goBtn.innerHTML = label;
    this.goBtn.title = target === this ? t('filterHint') : t('applyHint', { side: t(target.id) });
  }

  trackCursor() {
    if (this.view !== 'editor') return;
    const ast = this.ast();
    if (!ast) return;
    const off = this.model.getOffsetAt(this.editor.getPosition());
    const p = pathAtOffset(ast, off);
    this.selectedPath = p;
    this.showPath();
  }

  revealInEditor(path, focus = true) {
    const ast = this.ast();
    if (!ast) return;
    const hit = astNodeAt(ast, path);
    if (!hit) return;
    const start = this.model.getPositionAt(hit.keyRange ? hit.keyRange[0] : hit.node.start);
    const end = this.model.getPositionAt(hit.node.end);
    const range = { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column };
    this.editor.setSelection(range);
    this.editor.revealRangeInCenterIfOutsideViewport(range);
    if (focus) this.editor.focus();
  }

  revealPathFromInput() {
    const segs = parseSimplePath(this.pathIn.value);
    if (!segs) { this.applyFilter(); return; }
    this.selectedPath = segs;
    if (this.view === 'editor') this.revealInEditor(segs);
    else {
      const v = this.views[this.view];
      if (v && v.reveal) v.reveal(segs);
      if (v && v.focusPath) v.focusPath(segs);
    }
  }

  applyFilter() {
    const expr = this.pathIn.value.trim();
    const target = this.app.filterTarget(this);
    const st = this.state();
    // Nessun filtro: passa tutto il documento all'altro pannello.
    if (!expr) {
      if (target === this) { this.app.toast(t('applyNoTarget'), 'warn'); return; }
      if (st.empty) { this.app.toast(t('emptyForView'), 'warn'); return; }
      target.setText(this.getText());
      this.app.toast(t('sentAll', { side: t(target.id) }));
      this.app.afterApply(target);
      return;
    }
    if (!st.ok) { this.app.toast(t('invalidForView'), 'err'); return; }
    let res;
    try { res = runQuery(st.value, expr); }
    catch (e) { this.app.toast(t('filterError') + ': ' + e.message, 'err'); return; }
    if (!res.count) { this.app.toast(t('filterNoMatch'), 'warn'); return; }
    target.setValue(res.value);
    if (target !== this) { this.app.toast(t('filterResultOther', { side: t(target.id) })); this.app.afterApply(target); }
    else this.app.toast(t('filterResultHere'));
  }

  async loadFile(file) {
    try {
      const r = await importFile(file, this.app.settings);
      if (r.text !== undefined) {
        const p = tryParse(r.text, { jsonc: false });
        this.setText(p.ok && r.text.length < 20000000 ? stringify(p.value, indentUnit(this.app.settings)) : r.text);
      } else this.setValue(r.value);
      this.app.toast(t('importOk', { name: file.name }));
    } catch (e) {
      this.app.toast(t('importFail', { name: file.name, err: e.message }), 'err');
    }
  }

  layout() { this.editor.layout(); }
}

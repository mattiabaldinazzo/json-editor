// Confronto tra i due pannelli: diff testuale di Monaco (entrambi i lati modificabili) e elenco delle differenze strutturali.
import { parse, tryParse, stringify, isArr, isObj, isContainer, scalarText, pathToString, astNodeAt } from './jsonparse.js';
import { sortKeysDeep, indentUnit } from './ops.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY_CANDIDATES = ['id', '_id', 'uuid', 'key', 'code', 'codice', 'sku', 'name', 'nome'];
const MAX = 5000;

function same(a, b) {
  if (isContainer(a) || isContainer(b)) return isContainer(a) && isContainer(b) && stringify(a, 0) === stringify(b, 0);
  return typeof a === typeof b ? scalarText(a) === scalarText(b) : scalarText(a) === scalarText(b) && (a === null) === (b === null);
}

function pickKey(a, b, mode) {
  if (mode === 'index') return null;
  const all = [...a, ...b];
  if (!all.length || !all.every(isObj)) return null;
  const cands = mode && mode !== 'auto' ? [mode] : KEY_CANDIDATES;
  for (const k of cands) {
    const okA = a.every(o => k in o && !isContainer(o[k])) && new Set(a.map(o => scalarText(o[k]))).size === a.length;
    const okB = b.every(o => k in o && !isContainer(o[k])) && new Set(b.map(o => scalarText(o[k]))).size === b.length;
    if (okA && okB) return k;
  }
  return null;
}

export function structuralDiff(a, b, mode = 'auto') {
  const out = [];
  const walk = (x, y, pa, pb) => {
    if (out.length >= MAX) return;
    if (isObj(x) && isObj(y)) {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) {
        const inX = Object.prototype.hasOwnProperty.call(x, k), inY = Object.prototype.hasOwnProperty.call(y, k);
        if (inX && inY) walk(x[k], y[k], [...pa, k], [...pb, k]);
        else if (inX) out.push({ kind: 'removed', pa: [...pa, k], pb: null, a: x[k] });
        else out.push({ kind: 'added', pa: null, pb: [...pb, k], b: y[k] });
      }
      return;
    }
    if (isArr(x) && isArr(y)) {
      const key = pickKey(x, y, mode);
      if (key) {
        const mapY = new Map(y.map((o, i) => [scalarText(o[key]), i]));
        const seen = new Set();
        x.forEach((o, i) => {
          const j = mapY.get(scalarText(o[key]));
          if (j === undefined) out.push({ kind: 'removed', pa: [...pa, i], pb: null, a: o, label: `${key}=${scalarText(o[key])}` });
          else { seen.add(j); walk(o, y[j], [...pa, i], [...pb, j]); }
        });
        y.forEach((o, j) => { if (!seen.has(j)) out.push({ kind: 'added', pa: null, pb: [...pb, j], b: o, label: `${key}=${scalarText(o[key])}` }); });
      } else {
        const n = Math.max(x.length, y.length);
        for (let i = 0; i < n; i++) {
          if (i >= y.length) out.push({ kind: 'removed', pa: [...pa, i], pb: null, a: x[i] });
          else if (i >= x.length) out.push({ kind: 'added', pa: null, pb: [...pb, i], b: y[i] });
          else walk(x[i], y[i], [...pa, i], [...pb, i]);
        }
      }
      return;
    }
    if (!same(x, y)) out.push({ kind: 'changed', pa, pb, a: x, b: y });
  };
  walk(a, b, [], []);
  return out;
}

const short = v => {
  const s = isContainer(v) ? stringify(v, 0) : scalarText(v);
  return s.length > 70 ? s.slice(0, 69) + '…' : s;
};

export class DiffView {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.mode = 'auto';
    el.innerHTML = `
      <div class="diff-bar">
        <strong>${t('diffTitle')}</strong>
        <button class="btn" data-a="norm">${icon('sort', 16)} ${t('diffNormalize')}</button>
        <label class="lbl">${t('diffMatchBy')}</label>
        <select class="diff-mode"><option value="auto">${t('tlAuto')}</option><option value="index">${t('diffIndex')}</option>${KEY_CANDIDATES.map(k => `<option value="${k}">${k}</option>`).join('')}</select>
        <span class="grow"></span>
        <button class="btn primary" data-a="close">${icon('close', 16)} ${t('diffExit')}</button>
      </div>
      <div class="diff-body">
        <div class="diff-editor"></div>
        <aside class="diff-list"><div class="diff-list-head">${t('diffChanges')} <span class="diff-n"></span></div><div class="diff-items"></div></aside>
      </div>`;
    this.host = el.querySelector('.diff-editor');
    this.items = el.querySelector('.diff-items');
    this.count = el.querySelector('.diff-n');
    el.querySelector('[data-a=close]').onclick = () => app.toggleCompare(false);
    el.querySelector('[data-a=norm]').onclick = () => this.normalize();
    el.querySelector('.diff-mode').onchange = e => { this.mode = e.target.value; this.update(); };
    this.items.addEventListener('click', e => {
      const it = e.target.closest('[data-i]');
      if (it) this.reveal(this.changes[+it.dataset.i]);
    });
  }

  open(leftModel, rightModel) {
    const monaco = this.app.monaco;
    const s = this.app.settings;
    this.left = leftModel; this.right = rightModel;
    this.editor = monaco.editor.createDiffEditor(this.host, {
      originalEditable: true, automaticLayout: true, renderSideBySide: true, fontSize: s.fontSize,
      minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: s.wrap ? 'on' : 'off',
      ignoreTrimWhitespace: false, renderOverviewRuler: true, diffWordWrap: 'inherit',
      useInlineViewWhenSpaceIsLimited: true,
    });
    this.editor.setModel({ original: leftModel, modified: rightModel });
    let timer;
    const sched = () => { clearTimeout(timer); timer = setTimeout(() => this.update(), 300); };
    this.subs = [leftModel.onDidChangeContent(sched), rightModel.onDidChangeContent(sched)];
    this.update();
  }

  close() {
    this.subs?.forEach(d => d.dispose());
    if (this.editor) { this.editor.setModel(null); this.editor.dispose(); this.editor = null; }
  }

  update() {
    const jsonc = this.app.settings.jsonc;
    const a = tryParse(this.left.getValue(), { jsonc });
    const b = tryParse(this.right.getValue(), { jsonc });
    if (!a.ok || !b.ok) {
      this.changes = [];
      this.count.textContent = '';
      this.items.innerHTML = `<div class="diff-note">${escH(t('diffInvalid'))}</div>`;
      return;
    }
    this.changes = structuralDiff(a.value, b.value, this.mode);
    this.count.textContent = this.changes.length >= MAX ? MAX + '+' : this.changes.length;
    if (!this.changes.length) { this.items.innerHTML = `<div class="diff-note ok">${escH(t('diffNone'))}</div>`; return; }
    this.items.innerHTML = this.changes.map((c, i) => {
      const p = pathToString(c.pa || c.pb);
      const lab = c.kind === 'added' ? t('diffAdded') : c.kind === 'removed' ? t('diffRemoved') : t('diffChanged');
      const val = c.kind === 'changed'
        ? `<div class="dv"><span class="old">${escH(short(c.a))}</span> → <span class="new">${escH(short(c.b))}</span></div>`
        : `<div class="dv"><span class="${c.kind === 'added' ? 'new' : 'old'}">${escH(c.label || short(c.kind === 'added' ? c.b : c.a))}</span></div>`;
      return `<div class="ditem ${c.kind}" data-i="${i}"><div class="dp"><span class="dk">${lab}</span> ${escH(p)}</div>${val}</div>`;
    }).join('');
  }

  reveal(c) {
    const jsonc = this.app.settings.jsonc;
    const go = (model, ed, path) => {
      if (!path) return;
      try {
        const ast = parse(model.getValue(), { jsonc, ast: true });
        const hit = astNodeAt(ast, path);
        if (!hit) return;
        const start = model.getPositionAt(hit.keyRange ? hit.keyRange[0] : hit.node.start);
        const end = model.getPositionAt(hit.node.end);
        const range = { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column };
        ed.setSelection(range);
        ed.revealRangeInCenter(range);
      } catch { /* testo non valido */ }
    };
    go(this.left, this.editor.getOriginalEditor(), c.pa);
    go(this.right, this.editor.getModifiedEditor(), c.pb);
  }

  normalize() {
    const s = this.app.settings;
    for (const m of [this.left, this.right]) {
      const r = tryParse(m.getValue(), { jsonc: s.jsonc });
      if (!r.ok) continue;
      const text = stringify(sortKeysDeep(r.value), indentUnit(s));
      m.pushStackElement();
      m.pushEditOperations([], [{ range: m.getFullModelRange(), text }], () => null);
      m.pushStackElement();
    }
  }
}

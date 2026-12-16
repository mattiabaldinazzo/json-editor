// Vista tabella per array di oggetti: ordinamento, filtri per colonna, colonne nascoste e riordinabili, modifica celle.
import { isArr, isObj, isContainer, scalarText, typeOf, pathToString, getAt, setAt, parse, RawNum, stringify } from './jsonparse.js';
import { cellText, toCsv } from './convert.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Trova gli array nel documento, i piu grandi per primi.
function findArrays(root, limit = 200) {
  const out = [];
  const stack = [[root, []]];
  let visited = 0;
  while (stack.length && visited < 200000) {
    const [v, p] = stack.pop();
    visited++;
    if (isArr(v)) {
      const objs = v.filter(isObj).length;
      out.push({ path: p, len: v.length, objs });
      if (p.length < 8) v.slice(0, 50).forEach((x, i) => { if (isContainer(x)) stack.push([x, [...p, i]]); });
    } else if (isObj(v) && p.length < 8) {
      for (const k of Object.keys(v)) if (isContainer(v[k])) stack.push([v[k], [...p, k]]);
    }
  }
  out.sort((a, b) => (b.objs > 0) - (a.objs > 0) || b.len - a.len || a.path.length - b.path.length);
  return out.slice(0, limit);
}

// Appiattisce a.b.c ricordando il percorso reale di ogni colonna.
function flatPaths(obj, prefix, segs, rec, paths) {
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const key = prefix ? prefix + '.' + k : k;
    if (isObj(v) && Object.keys(v).length) flatPaths(v, key, [...segs, k], rec, paths);
    else { rec[key] = v; paths[key] = [...segs, k]; }
  }
}

function cmp(a, b) {
  const ta = a === undefined ? 0 : 1, tb = b === undefined ? 0 : 1;
  if (ta !== tb) return tb - ta;
  const na = typeof a === 'number' || a instanceof RawNum, nb = typeof b === 'number' || b instanceof RawNum;
  if (na && nb) return Number(a) - Number(b);
  return cellText(a).localeCompare(cellText(b), undefined, { numeric: true, sensitivity: 'base' });
}

// Filtro colonna: testo contenuto, oppure confronto numerico con > < >= <= = !=
function makeFilter(expr) {
  const s = expr.trim();
  if (!s) return null;
  const m = /^(>=|<=|!=|>|<|=)\s*(.*)$/.exec(s);
  if (m) {
    const op = m[1], rhs = m[2];
    const num = Number(rhs);
    const isNumRhs = rhs !== '' && !Number.isNaN(num);
    return v => {
      if (op === '=' || op === '!=') {
        const eq = isNumRhs && v !== null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) === num : cellText(v).toLowerCase() === rhs.toLowerCase();
        return op === '=' ? eq : !eq;
      }
      if (!isNumRhs) {
        const c = cellText(v).localeCompare(rhs, undefined, { numeric: true });
        return op === '>' ? c > 0 : op === '<' ? c < 0 : op === '>=' ? c >= 0 : c <= 0;
      }
      if (v === null || v === undefined || v === '') return false;
      const x = Number(v);
      if (Number.isNaN(x)) return false;
      return op === '>' ? x > num : op === '<' ? x < num : op === '>=' ? x >= num : x <= num;
    };
  }
  const q = s.toLowerCase();
  return v => cellText(v).toLowerCase().includes(q);
}

export class TableView {
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.srcPath = null;
    this.flat = true;
    this.sort = null;
    this.filters = {};
    this.hidden = new Set();
    this.order = null;
    el.innerHTML = `
      <div class="view-bar">
        <label class="lbl">${t('tableSource')}</label><select class="tb-src"></select>
        <label class="chk"><input type="checkbox" class="tb-flat" checked> ${t('tableFlatten')}</label>
        <div class="dd">
          <button class="ib" data-a="cols" title="${t('tableColumns')}">${icon('columns')}</button>
          <div class="dd-menu tb-cols"></div>
        </div>
        <button class="ib" data-a="csv" title="${t('tableCopyCsv')}">${icon('copy')}</button>
        <span class="view-info"></span>
      </div>
      <div class="tb-scroll"><table class="tb"><thead></thead><tbody></tbody></table></div>`;
    this.srcSel = el.querySelector('.tb-src');
    this.scroller = el.querySelector('.tb-scroll');
    this.thead = el.querySelector('thead');
    this.tbody = el.querySelector('tbody');
    this.info = el.querySelector('.view-info');
    this.colsMenu = el.querySelector('.tb-cols');
    this.srcSel.onchange = () => { this.srcPath = JSON.parse(this.srcSel.value); this.resetCols(); this.compute(); };
    el.querySelector('.tb-flat').onchange = e => { this.flat = e.target.checked; this.resetCols(); this.compute(); };
    el.querySelector('[data-a=cols]').onclick = e => { e.stopPropagation(); this.colsMenu.classList.toggle('open'); this.paintColsMenu(); };
    document.addEventListener('click', e => { if (!e.target.closest('.dd')) this.colsMenu.classList.remove('open'); });
    el.querySelector('[data-a=csv]').onclick = () => this.ctx.copy(toCsv(this.visibleRows().map(r => this.pickVisible(r.rec)), ','));
    this.scroller.addEventListener('scroll', () => this.paintBody());
    this.tbody.addEventListener('dblclick', e => this.onDbl(e));
    this.tbody.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-i]');
      if (!tr) return;
      const row = this.view[+tr.dataset.i];
      const td = e.target.closest('td[data-c]');
      const path = [...this.srcPath, row.idx];
      if (td && isObj(getAt(this.value, path))) {
        const c = this.colsVisible()[+td.dataset.c];
        if (row.rec[c] !== undefined) path.push(...(this.flat ? (row.paths[c] || [c]) : [c]));
      }
      this.selIdx = row.idx;
      this.ctx.onSelectPath(path);
      this.tbody.querySelectorAll('tr.sel').forEach(r => r.classList.remove('sel'));
      tr.classList.add('sel');
    });
  }

  resetCols() { this.sort = null; this.filters = {}; this.hidden = new Set(); this.order = null; }

  render(state) {
    if (!state.ok) { this.value = undefined; this.thead.innerHTML = ''; this.tbody.innerHTML = ''; this.info.textContent = ''; this.srcSel.innerHTML = ''; this.scroller.dataset.msg = state.empty ? t('emptyForView') : t('invalidForView'); return; }
    delete this.scroller.dataset.msg;
    this.value = state.value;
    const arrays = findArrays(this.value);
    this.arrays = arrays;
    if (!arrays.length) { this.thead.innerHTML = ''; this.tbody.innerHTML = ''; this.srcSel.innerHTML = ''; this.scroller.dataset.msg = t('tableNoArray'); this.info.textContent = ''; return; }
    const keyOf = p => JSON.stringify(p);
    if (!this.srcPath || !arrays.some(a => keyOf(a.path) === keyOf(this.srcPath))) { this.srcPath = arrays[0].path; this.resetCols(); }
    this.srcSel.innerHTML = arrays.map(a => `<option value="${escH(keyOf(a.path))}"${keyOf(a.path) === keyOf(this.srcPath) ? ' selected' : ''}>${escH(pathToString(a.path))} (${a.len})</option>`).join('');
    this.compute();
  }

  // Preferisce l'array che contiene il percorso selezionato altrove.
  focusPath(path) {
    if (!this.arrays) return;
    let best = null;
    for (const a of this.arrays) if (a.path.length <= path.length && a.path.every((s, i) => s === path[i]) && (!best || a.path.length > best.path.length)) best = a;
    if (best && JSON.stringify(best.path) !== JSON.stringify(this.srcPath)) { this.srcPath = best.path; this.resetCols(); this.render({ ok: true, value: this.value }); }
  }

  compute() {
    const arr = getAt(this.value, this.srcPath) || [];
    const rows = arr.map((it, idx) => {
      if (!isObj(it)) return { idx, rec: { [t('value')]: it } };
      if (!this.flat) return { idx, rec: it };
      const rec = {}, paths = {};
      flatPaths(it, '', [], rec, paths);
      return { idx, rec, paths };
    });
    const cols = [];
    const seen = new Set();
    for (const r of rows) for (const k of Object.keys(r.rec)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
    if (this.order) {
      const known = this.order.filter(c => seen.has(c));
      this.cols = [...known, ...cols.filter(c => !known.includes(c))];
    } else this.cols = cols;
    this.rows = rows;
    this.applyView();
    this.paintHead();
    this.paintBody(true);
  }

  colsVisible() { return this.cols.filter(c => !this.hidden.has(c)); }
  pickVisible(rec) { const o = {}; for (const c of this.colsVisible()) o[c] = rec[c]; return o; }

  applyView() {
    let v = this.rows;
    const fs = Object.entries(this.filters).map(([c, e]) => [c, makeFilter(e)]).filter(x => x[1]);
    if (fs.length) v = v.filter(r => fs.every(([c, f]) => f(r.rec[c])));
    if (this.sort) {
      const { col, dir } = this.sort;
      v = v.slice().sort((a, b) => dir * cmp(a.rec[col], b.rec[col]));
    }
    this.view = v;
    this.info.textContent = v.length === this.rows.length ? t('tableRows', { n: v.length.toLocaleString() }) : t('tableRowsFiltered', { n: v.length.toLocaleString(), tot: this.rows.length.toLocaleString() });
  }

  visibleRows() { return this.view || []; }

  paintHead() {
    const cols = this.colsVisible();
    const arrow = c => this.sort && this.sort.col === c ? (this.sort.dir > 0 ? icon('arrowUp', 12) : icon('arrowDown', 12)) : '';
    this.thead.innerHTML = `<tr><th class="rn">#</th>${cols.map((c, i) => `<th draggable="true" data-c="${i}" title="${escH(c)}"><span class="th-l">${escH(c)}</span><span class="th-s">${arrow(c)}</span></th>`).join('')}</tr>
      <tr class="frow"><th class="rn"></th>${cols.map((c, i) => `<th><input data-f="${i}" placeholder="${t('tableFilter')}" value="${escH(this.filters[c] || '')}"></th>`).join('')}</tr>`;
    this.thead.querySelectorAll('th[data-c]').forEach(th => {
      const c = cols[+th.dataset.c];
      th.onclick = () => {
        if (!this.sort || this.sort.col !== c) this.sort = { col: c, dir: 1 };
        else if (this.sort.dir === 1) this.sort.dir = -1;
        else this.sort = null;
        this.applyView(); this.paintHead(); this.paintBody(true);
      };
      th.ondragstart = e => { e.dataTransfer.setData('text/x-col', c); e.dataTransfer.effectAllowed = 'move'; };
      th.ondragover = e => { if (e.dataTransfer.types.includes('text/x-col')) { e.preventDefault(); th.classList.add('drop'); } };
      th.ondragleave = () => th.classList.remove('drop');
      th.ondrop = e => {
        e.preventDefault();
        th.classList.remove('drop');
        const from = e.dataTransfer.getData('text/x-col');
        if (!from || from === c) return;
        const order = this.cols.filter(x => x !== from);
        order.splice(order.indexOf(c), 0, from);
        this.order = order;
        this.cols = order;
        this.paintHead(); this.paintBody(true);
      };
    });
    let timer;
    this.thead.querySelectorAll('input[data-f]').forEach(inp => {
      inp.oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { this.filters[cols[+inp.dataset.f]] = inp.value; this.applyView(); this.paintBody(true); }, 200);
      };
    });
  }

  paintColsMenu() {
    this.colsMenu.innerHTML = `<div class="dd-actions"><button data-x="all">${t('showAll')}</button><button data-x="none">${t('hideAll')}</button></div>` +
      this.cols.map((c, i) => `<label class="chk"><input type="checkbox" data-i="${i}"${this.hidden.has(c) ? '' : ' checked'}> ${escH(c)}</label>`).join('');
    this.colsMenu.onclick = e => e.stopPropagation();
    this.colsMenu.querySelector('[data-x=all]').onclick = () => { this.hidden.clear(); this.paintColsMenu(); this.paintHead(); this.paintBody(true); };
    this.colsMenu.querySelector('[data-x=none]').onclick = () => { this.hidden = new Set(this.cols); this.paintColsMenu(); this.paintHead(); this.paintBody(true); };
    this.colsMenu.querySelectorAll('input').forEach(cb => {
      cb.onchange = () => { const c = this.cols[+cb.dataset.i]; if (cb.checked) this.hidden.delete(c); else this.hidden.add(c); this.paintHead(); this.paintBody(true); };
    });
  }

  paintBody(force) {
    if (!this.view) return;
    if (this.editing) return;
    const rowH = Math.round(this.ctx.settings.fontSize * 2.1);
    const headH = this.thead.offsetHeight || 60;
    const h = this.scroller.clientHeight || 600;
    const top = Math.max(0, this.scroller.scrollTop - headH);
    const from = Math.max(0, Math.floor(top / rowH) - 15);
    const to = Math.min(this.view.length, Math.ceil((top + h) / rowH) + 15);
    if (!force && from === this.lastFrom && to === this.lastTo) return;
    this.lastFrom = from; this.lastTo = to;
    const cols = this.colsVisible();
    const parts = [`<tr class="spacer" style="height:${from * rowH}px"></tr>`];
    for (let i = from; i < to; i++) {
      const r = this.view[i];
      parts.push(`<tr data-i="${i}" style="height:${rowH}px"${r.idx === this.selIdx ? ' class="sel"' : ''}><td class="rn">${r.idx}</td>${cols.map((c, ci) => {
        const v = r.rec[c];
        if (v === undefined) return `<td data-c="${ci}" class="undef"></td>`;
        const ty = typeOf(v);
        const txt = isContainer(v) ? stringify(v, 0) : (typeof v === 'string' ? v : scalarText(v));
        return `<td data-c="${ci}" class="t-${ty}" title="${escH(txt.length > 300 ? txt.slice(0, 300) + '…' : txt)}">${escH(txt.length > 200 ? txt.slice(0, 200) + '…' : txt)}</td>`;
      }).join('')}</tr>`);
    }
    parts.push(`<tr class="spacer" style="height:${(this.view.length - to) * rowH}px"></tr>`);
    this.tbody.innerHTML = parts.join('');
  }

  onDbl(e) {
    const td = e.target.closest('td[data-c]');
    const tr = e.target.closest('tr[data-i]');
    if (!td || !tr) return;
    const row = this.view[+tr.dataset.i];
    const col = this.colsVisible()[+td.dataset.c];
    const v = row.rec[col];
    if (isContainer(v)) return;
    const arr = getAt(this.value, this.srcPath);
    const item = arr[row.idx];
    let path;
    if (!isObj(item)) path = [...this.srcPath, row.idx];
    else if (this.flat) path = [...this.srcPath, row.idx, ...(row.paths[col] || [col])];
    else path = [...this.srcPath, row.idx, col];
    const inp = document.createElement('input');
    inp.className = 'inline-edit cell';
    const initial = v === undefined ? '' : typeof v === 'string' ? v : scalarText(v);
    inp.value = initial;
    td.textContent = '';
    td.appendChild(inp);
    inp.focus();
    inp.select();
    this.editing = true;
    let done = false;
    const finish = commit => {
      if (done) return;
      done = true;
      this.editing = false;
      if (commit && inp.value !== initial) {
        let nv;
        if (typeof v === 'string' || v === undefined) nv = inp.value;
        else { try { nv = parse(inp.value.trim()); if (isContainer(nv)) nv = inp.value; } catch { nv = inp.value; } }
        this.ctx.onEdit(setAt(this.value, path, nv));
      } else this.paintBody(true);
    };
    inp.onkeydown = ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); else if (ev.key === 'Escape') finish(false); };
    inp.onblur = () => finish(true);
  }

  destroy() {}
}

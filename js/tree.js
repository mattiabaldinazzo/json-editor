// Vista ad albero con scorrimento virtuale, ricerca, modifica in linea.
import { isArr, isObj, isContainer, scalarText, typeOf, pathKey, getAt, setAt, renameKeyAt, deleteAt, parse, RawNum } from './jsonparse.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class TreeView {
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.allMode = false;
    this.expanded = new Set();
    this.collapsed = new Set();
    this.query = '';
    this.rows = [];
    this.selected = null;
    this.value = undefined;
    this.initialized = false;
    el.innerHTML = `
      <div class="view-bar">
        <div class="search-box">${icon('search', 15)}<input type="search" class="tree-q" placeholder="${t('search')}"></div>
        <button class="ib" data-a="expand" title="${t('expandAll')}">${icon('expand')}</button>
        <button class="ib" data-a="collapse" title="${t('collapseAll')}">${icon('collapse')}</button>
        <span class="view-info"></span>
      </div>
      <div class="tree-scroll" tabindex="0"><div class="tree-inner"></div></div>`;
    this.scroller = el.querySelector('.tree-scroll');
    this.inner = el.querySelector('.tree-inner');
    this.info = el.querySelector('.view-info');
    el.querySelector('[data-a=expand]').onclick = () => { this.allMode = true; this.collapsed.clear(); this.rebuild(); };
    el.querySelector('[data-a=collapse]').onclick = () => { this.allMode = false; this.expanded.clear(); this.expanded.add(pathKey([])); this.rebuild(); };
    const q = el.querySelector('.tree-q');
    let timer;
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { this.query = q.value.trim().toLowerCase(); this.rebuild(); }, 200); };
    this.scroller.addEventListener('scroll', () => this.paint());
    this.inner.addEventListener('click', e => this.onClick(e));
    this.inner.addEventListener('dblclick', e => this.onDbl(e));
    this.scroller.addEventListener('keydown', e => this.onKey(e));
    this.ro = new ResizeObserver(() => this.paint());
    this.ro.observe(this.scroller);
  }

  isExpanded(pk) { return this.allMode ? !this.collapsed.has(pk) : this.expanded.has(pk); }
  setExpanded(pk, on) {
    if (this.allMode) { if (on) this.collapsed.delete(pk); else this.collapsed.add(pk); }
    else if (on) this.expanded.add(pk); else this.expanded.delete(pk);
  }

  render(state) {
    if (!state.ok) { this.value = undefined; this.rows = []; this.inner.style.height = '0'; this.inner.innerHTML = `<div class="view-msg">${escH(state.empty ? t('emptyForView') : t('invalidForView'))}</div>`; this.info.textContent = ''; return; }
    this.value = state.value;
    if (!this.initialized) { this.initExpansion(); this.initialized = true; }
    this.rebuild();
  }

  // Espande i primi livelli finche le righe visibili restano poche.
  initExpansion() {
    this.expanded = new Set([pathKey([])]);
    let frontier = [[[], this.value]];
    let visible = 1;
    for (let depth = 0; depth < 6 && frontier.length; depth++) {
      const next = [];
      let add = 0;
      for (const [p, v] of frontier) {
        const kids = isArr(v) ? v.map((x, i) => [i, x]) : isObj(v) ? Object.keys(v).map(k => [k, v[k]]) : [];
        add += kids.length;
        for (const [k, x] of kids) if (isContainer(x)) next.push([[...p, k], x]);
      }
      if (visible + add > 400 && depth > 0) break;
      for (const [p] of frontier) this.expanded.add(pathKey(p));
      visible += add;
      frontier = next;
    }
  }

  rebuild() {
    if (this.value === undefined) return;
    const rows = [];
    const q = this.query;
    let keep = null;
    if (q) {
      keep = new Set();
      const walk = (v, p, k) => {
        let hit = k !== undefined && String(k).toLowerCase().includes(q);
        if (isContainer(v)) {
          const kids = isArr(v) ? v.map((x, i) => [i, x]) : Object.keys(v).map(kk => [kk, v[kk]]);
          for (const [kk, x] of kids) if (walk(x, [...p, kk], kk)) hit = true;
        } else if (scalarText(v).toLowerCase().includes(q)) hit = true;
        if (hit) keep.add(pathKey(p));
        return hit;
      };
      walk(this.value, [], undefined);
    }
    const LIMIT = 2000000;
    const visit = (v, p, key, depth, last) => {
      if (rows.length > LIMIT) return;
      const pk = pathKey(p);
      if (keep && !keep.has(pk)) return;
      if (isContainer(v)) {
        const arr = isArr(v);
        const n = arr ? v.length : Object.keys(v).length;
        const open = (keep ? true : this.isExpanded(pk)) && n > 0;
        rows.push({ kind: open ? 'open' : 'node', depth, key, path: p, v, arr, n, last });
        if (open) {
          if (arr) v.forEach((x, i) => visit(x, [...p, i], i, depth + 1, i === n - 1));
          else { const ks = Object.keys(v); ks.forEach((k, i) => visit(v[k], [...p, k], k, depth + 1, i === ks.length - 1)); }
          rows.push({ kind: 'close', depth, arr, last, path: p });
        }
      } else rows.push({ kind: 'leaf', depth, key, path: p, v, last });
    };
    visit(this.value, [], undefined, 0, true);
    this.rows = rows;
    this.rowH = Math.round(this.ctx.settings.fontSize * 1.75);
    this.inner.style.height = rows.length * this.rowH + 'px';
    this.info.textContent = rows.length.toLocaleString() + ' ' + (this.ctx.lang() === 'en' ? 'rows' : 'righe');
    this.paint(true);
  }

  paint(force) {
    if (!this.rows.length) return;
    // Durante una modifica in linea non ridisegnare: si perderebbe il campo di testo.
    if (this.editing) { this.pendingPaint = true; return; }
    const h = this.scroller.clientHeight || 600;
    const top = this.scroller.scrollTop;
    const from = Math.max(0, Math.floor(top / this.rowH) - 20);
    const to = Math.min(this.rows.length, Math.ceil((top + h) / this.rowH) + 20);
    if (!force && from === this.lastFrom && to === this.lastTo) return;
    this.lastFrom = from; this.lastTo = to;
    const selKey = this.selected ? pathKey(this.selected) : null;
    const html = [];
    for (let i = from; i < to; i++) {
      const r = this.rows[i];
      const pad = 10 + r.depth * 18;
      const sel = r.kind !== 'close' && selKey === pathKey(r.path) ? ' sel' : '';
      let keyHtml = '';
      if (r.key !== undefined && r.kind !== 'close') {
        keyHtml = typeof r.key === 'number'
          ? `<span class="t-index">${r.key}</span><span class="t-punc">: </span>`
          : `<span class="t-key" data-k="1">${escH(r.key)}</span><span class="t-punc">: </span>`;
      }
      const comma = r.last ? '' : '<span class="t-punc">,</span>';
      let body;
      if (r.kind === 'open') {
        body = `<span class="caret open" data-t="1">${icon('chevron', 12)}</span>${keyHtml}<span class="t-punc">${r.arr ? '[' : '{'}</span> <span class="t-meta">${r.n} ${r.arr ? 'el.' : (this.ctx.lang() === 'en' ? 'keys' : 'chiavi')}</span>`;
      } else if (r.kind === 'node') {
        body = `<span class="caret${r.n ? '' : ' none'}" data-t="1">${icon('chevron', 12)}</span>${keyHtml}<span class="t-punc">${r.arr ? '[' : '{'}</span><span class="t-meta collapsed-n" data-t="1">${r.n ? ' ' + r.n + ' ' : ''}</span><span class="t-punc">${r.arr ? ']' : '}'}</span>${comma}`;
      } else if (r.kind === 'close') {
        body = `<span class="caret none"></span><span class="t-punc">${r.arr ? ']' : '}'}</span>${comma}`;
      } else {
        const ty = typeOf(r.v);
        body = `<span class="caret none"></span>${keyHtml}<span class="t-${ty} val" data-v="1">${escH(scalarText(r.v))}</span>${comma}`;
      }
      html.push(`<div class="trow${sel}" data-i="${i}" style="top:${i * this.rowH}px;height:${this.rowH}px;padding-left:${pad}px">${body}</div>`);
    }
    this.inner.innerHTML = html.join('');
  }

  rowFromEvent(e) {
    const el = e.target.closest('.trow');
    return el ? this.rows[+el.dataset.i] : null;
  }

  onClick(e) {
    const r = this.rowFromEvent(e);
    if (!r) return;
    if (e.target.closest('[data-t]') && (r.kind === 'open' || r.kind === 'node')) {
      const pk = pathKey(r.path);
      this.setExpanded(pk, r.kind !== 'open');
      if (this.query) { this.query = ''; this.el.querySelector('.tree-q').value = ''; }
      this.rebuild();
      return;
    }
    if (r.kind === 'close') return;
    this.select(r.path);
  }

  select(path) {
    this.selected = path;
    this.ctx.onSelectPath(path);
    // Aggiorna solo la classe: ridisegnare le righe interromperebbe il doppio clic.
    const pk = pathKey(path);
    this.inner.querySelectorAll('.trow').forEach(el => {
      const r = this.rows[+el.dataset.i];
      el.classList.toggle('sel', !!r && r.kind !== 'close' && pathKey(r.path) === pk);
    });
    this.scroller.focus({ preventScroll: true });
  }

  onKey(e) {
    if (e.target.tagName === 'INPUT') return;
    const idx = this.selected ? this.rows.findIndex(r => r.kind !== 'close' && pathKey(r.path) === pathKey(this.selected)) : -1;
    const r = this.rows[idx];
    const move = d => {
      let i = idx + d;
      while (this.rows[i] && this.rows[i].kind === 'close') i += d;
      if (this.rows[i]) {
        this.select(this.rows[i].path);
        const y = i * this.rowH;
        if (y < this.scroller.scrollTop) this.scroller.scrollTop = y;
        else if (y + this.rowH > this.scroller.scrollTop + this.scroller.clientHeight) this.scroller.scrollTop = y + this.rowH - this.scroller.clientHeight;
      }
    };
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'ArrowRight' && r && r.kind === 'node' && r.n) { e.preventDefault(); this.setExpanded(pathKey(r.path), true); this.rebuild(); }
    else if (e.key === 'ArrowLeft' && r) {
      e.preventDefault();
      if (r.kind === 'open') { this.setExpanded(pathKey(r.path), false); this.rebuild(); }
      else if (r.path.length) this.select(r.path.slice(0, -1));
    } else if ((e.key === 'Delete') && r && r.path.length) {
      e.preventDefault();
      this.ctx.onEdit(deleteAt(this.value, r.path));
      this.selected = r.path.slice(0, -1);
    } else if (e.key === 'Enter' && r && r.kind === 'leaf') {
      e.preventDefault();
      const row = this.inner.querySelector(`.trow[data-i="${idx}"] .val`);
      if (row) this.editValue(r, row);
    }
  }

  onDbl(e) {
    const r = this.rowFromEvent(e);
    if (!r) return;
    if (e.target.closest('[data-v]') && r.kind === 'leaf') this.editValue(r, e.target.closest('[data-v]'));
    else if (e.target.closest('[data-k]') && typeof r.key === 'string') this.editKey(r, e.target.closest('[data-k]'));
  }

  inlineInput(anchor, initial, onCommit) {
    const inp = document.createElement('input');
    inp.className = 'inline-edit';
    inp.value = initial;
    inp.title = t('editHint');
    anchor.replaceWith(inp);
    inp.focus();
    inp.select();
    this.editing = true;
    let done = false;
    const finish = commit => {
      if (done) return;
      done = true;
      this.editing = false;
      if (commit && inp.value !== initial) onCommit(inp.value);
      else this.paint(true);
      this.pendingPaint = false;
    };
    inp.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    };
    inp.onblur = () => finish(true);
  }

  editValue(r, anchor) {
    const initial = typeof r.v === 'string' ? r.v : scalarText(r.v);
    this.inlineInput(anchor, initial, txt => {
      let nv;
      if (typeof r.v === 'string') nv = txt;
      else { try { nv = parse(txt.trim()); if (isContainer(nv)) nv = txt; } catch { nv = txt; } }
      this.ctx.onEdit(setAt(this.value, r.path, nv));
    });
  }

  editKey(r, anchor) {
    this.inlineInput(anchor, r.key, txt => {
      if (!txt) return;
      this.ctx.onEdit(renameKeyAt(this.value, r.path, txt));
      this.selected = [...r.path.slice(0, -1), txt];
    });
  }

  // Mostra e seleziona un percorso, espandendo gli antenati.
  reveal(path) {
    if (this.value === undefined || getAt(this.value, path) === undefined) return;
    for (let k = 0; k < path.length; k++) this.setExpanded(pathKey(path.slice(0, k)), true);
    this.selected = path;
    this.rebuild();
    const i = this.rows.findIndex(r => r.kind !== 'close' && pathKey(r.path) === pathKey(path));
    if (i >= 0) this.scroller.scrollTop = Math.max(0, i * this.rowH - this.scroller.clientHeight / 3);
  }

  destroy() { this.ro.disconnect(); }
}

export { RawNum };

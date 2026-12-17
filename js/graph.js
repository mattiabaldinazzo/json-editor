// Vista a grafo: una scheda per ogni oggetto o array, collegate da curve. Pan, zoom, adatta, schermo intero.
import { isArr, isObj, isContainer, scalarText, typeOf, pathKey, stringify, setAt, renameKeyAt, parse } from './jsonparse.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MAX_CARDS = 3000;
const MAX_ROWS = 150;

function inlineArray(v) {
  if (!isArr(v) || v.length > 12 || v.some(isContainer)) return null;
  const s = '[' + v.map(scalarText).join(', ') + ']';
  return s.length <= 64 ? s : null;
}

export class GraphView {
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    // collapsed: schede con tutti i figli nascosti. pinned: singoli figli aperti a mano.
    this.collapsed = new Set();
    this.pinned = new Set();
    this.initialized = false;
    this.tx = 40; this.ty = 40; this.k = 1;
    this.highlight = null;
    el.innerHTML = `
      <div class="graph-wrap">
        <div class="graph-viewport" tabindex="-1"><div class="graph-stage"><svg class="graph-edges"></svg><div class="graph-cards"></div></div></div>
        <div class="graph-tools">
          <button class="ib" data-a="full" title="${t('fullscreen')}">${icon('fullscreen')}</button>
          <button class="ib" data-a="fit" title="${t('fit')}">${icon('fit')}</button>
          <button class="ib" data-a="in" title="${t('zoomIn')}">${icon('zoomIn')}</button>
          <button class="ib" data-a="out" title="${t('zoomOut')}">${icon('zoomOut')}</button>
          <button class="ib" data-a="expand" title="${t('expandAll')}">${icon('expand')}</button>
          <button class="ib" data-a="collapse" title="${t('collapseAll')}">${icon('collapse')}</button>
        </div>
        <div class="graph-note"></div>
      </div>`;
    this.wrap = el.querySelector('.graph-wrap');
    this.vp = el.querySelector('.graph-viewport');
    this.stage = el.querySelector('.graph-stage');
    this.svg = el.querySelector('.graph-edges');
    this.cardsEl = el.querySelector('.graph-cards');
    this.note = el.querySelector('.graph-note');
    const act = {
      full: () => { if (document.fullscreenElement) document.exitFullscreen(); else this.wrap.requestFullscreen?.(); },
      fit: () => this.fit(),
      in: () => this.smoothZoom(1.3),
      out: () => this.smoothZoom(1 / 1.3),
      expand: () => { this.collapsed.clear(); this.pinned.clear(); this.rebuild(); this.fit(); },
      collapse: () => { this.collapseAll(); this.rebuild(); this.fit(); },
    };
    el.querySelectorAll('.graph-tools [data-a]').forEach(b => { b.onclick = () => act[b.dataset.a](); });
    this.bindPanZoom();
    this.cardsEl.addEventListener('click', e => this.onClick(e));
    this.cardsEl.addEventListener('dblclick', e => this.onDbl(e));
    this.vp.addEventListener('keydown', e => this.onKey(e));
    this.svg.addEventListener('click', e => {
      if (this.suppressClick) return;
      const p = e.target.closest('[data-to]');
      if (p) this.selectCard(p.dataset.to, true);
    });
    document.addEventListener('fullscreenchange', () => setTimeout(() => this.fit(), 50));
  }

  bindPanZoom() {
    // Il trascinamento parte ovunque, anche sopra le schede. Sotto i 4 px resta un clic.
    // Con due dita (touch): zoom con la distanza tra le dita, spostamento con il punto medio.
    let drag = null;
    let pinch = null;
    const pts = new Map();
    const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
    this.vp.addEventListener('pointerdown', e => {
      if ((e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('.graph-tools') || e.target.closest('input')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        // Seconda dita: annulla il trascinamento e inizia il pinch
        this.stopZoomAnim();
        for (const id of pts.keys()) { try { this.vp.setPointerCapture(id); } catch { /* gia rilasciato */ } }
        const m = mid();
        pinch = { d: m.d, x: m.x, y: m.y };
        if (drag) drag.moved = true;
        return;
      }
      drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty, id: e.pointerId, moved: false };
    });
    this.vp.addEventListener('pointermove', e => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const m = mid();
        const r = this.vp.getBoundingClientRect();
        this.tx += m.x - pinch.x;
        this.ty += m.y - pinch.y;
        this.zoomAt(m.d / (pinch.d || 1), m.x - r.left, m.y - r.top);
        pinch = { d: m.d, x: m.x, y: m.y };
        return;
      }
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 4) return;
        drag.moved = true;
        this.vp.setPointerCapture(drag.id);
        this.vp.classList.add('grabbing');
        window.getSelection()?.removeAllRanges();
      }
      this.tx = drag.tx + dx;
      this.ty = drag.ty + dy;
      this.applyTransform();
    });
    const end = e => {
      pts.delete(e.pointerId);
      if (pinch) {
        if (pts.size < 2) pinch = null;
        // Il dito rimasto riprende il trascinamento da dove si trova
        if (pts.size === 1) { const [id, p0] = [...pts.entries()][0]; drag = { x: p0.x, y: p0.y, tx: this.tx, ty: this.ty, id, moved: true }; }
        else drag = null;
        this.suppressClick = true;
        setTimeout(() => { this.suppressClick = false; }, 0);
        return;
      }
      if (drag && drag.moved) {
        // Evita che il rilascio dopo un trascinamento conti come clic
        this.suppressClick = true;
        setTimeout(() => { this.suppressClick = false; }, 0);
      }
      drag = null;
      this.vp.classList.remove('grabbing');
    };
    this.vp.addEventListener('pointerup', end);
    this.vp.addEventListener('pointercancel', end);
    // Zoom con rotellina o trackpad: proporzionale al movimento e animato, centrato sul puntatore.
    this.vp.addEventListener('wheel', e => {
      e.preventDefault();
      const r = this.vp.getBoundingClientRect();
      const cx = e.clientX - r.left, cy = e.clientY - r.top;
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 33;
      else if (e.deltaMode === 2) dy *= r.height;
      if (e.ctrlKey) {
        // Pinch del trackpad: eventi gia continui, si applicano subito
        this.stopZoomAnim();
        this.zoomAt(Math.exp(-dy * 0.01), cx, cy);
      } else this.smoothZoom(Math.exp(-dy * 0.0018), cx, cy);
    }, { passive: false });
  }

  smoothZoom(f, cx, cy) {
    if (cx === undefined) { cx = this.vp.clientWidth / 2; cy = this.vp.clientHeight / 2; }
    const base = this.zoomAnim ? this.zoomAnim.target : this.k;
    const target = Math.min(3, Math.max(0.05, base * f));
    this.zoomAnim = { target, cx, cy };
    if (this.zoomRaf) return;
    const step = () => {
      const z = this.zoomAnim;
      if (!z) { this.zoomRaf = null; return; }
      const diff = z.target - this.k;
      if (Math.abs(diff) < this.k * 0.002) { this.zoomAt(z.target / this.k, z.cx, z.cy); this.zoomAnim = null; this.zoomRaf = null; return; }
      this.zoomAt((this.k + diff * 0.3) / this.k, z.cx, z.cy);
      this.zoomRaf = requestAnimationFrame(step);
    };
    this.zoomRaf = requestAnimationFrame(step);
  }

  stopZoomAnim() {
    if (this.zoomRaf) cancelAnimationFrame(this.zoomRaf);
    this.zoomRaf = null;
    this.zoomAnim = null;
  }

  zoomAt(f, cx, cy) {
    if (cx === undefined) { cx = this.vp.clientWidth / 2; cy = this.vp.clientHeight / 2; }
    const k = Math.min(3, Math.max(0.05, this.k * f));
    const real = k / this.k;
    this.tx = cx - (cx - this.tx) * real;
    this.ty = cy - (cy - this.ty) * real;
    this.k = k;
    this.applyTransform();
  }

  applyTransform() { this.stage.style.transform = `translate(${this.tx}px,${this.ty}px) scale(${this.k})`; }

  render(state) {
    if (!state.ok) { this.value = undefined; this.cardsEl.innerHTML = `<div class="view-msg">${escH(state.empty ? t('emptyForView') : t('invalidForView'))}</div>`; this.svg.innerHTML = ''; this.note.textContent = ''; this.stage.style.transform = 'none'; return; }
    const first = !this.initialized || this.value === undefined;
    this.value = state.value;
    // All'apertura si vede solo la radice: i figli si aprono con un clic.
    if (!this.initialized) { this.collapseAll(); this.initialized = true; }
    this.rebuild();
    if (first) requestAnimationFrame(() => this.fit());
  }

  childrenOf(v) {
    if (isArr(v)) return v.map((x, i) => [i, x]);
    if (isObj(v)) return Object.keys(v).map(k => [k, v[k]]);
    return [];
  }

  collapseAll() {
    this.collapsed = new Set();
    this.pinned = new Set();
    const walk = (v, p) => {
      if (!isContainer(v)) return;
      this.collapsed.add(pathKey(p));
      for (const [k, x] of this.childrenOf(v)) if (isContainer(x)) walk(x, [...p, k]);
    };
    walk(this.value, []);
  }

  measure(text) {
    if (!this.ctx2d) {
      this.ctx2d = document.createElement('canvas').getContext('2d');
    }
    this.ctx2d.font = `${this.fs}px ${getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace'}`;
    return this.ctx2d.measureText(text).width;
  }

  rebuild() {
    if (this.value === undefined) return;
    if (this.editing) { this.pendingRebuild = true; return; }
    this.fs = Math.max(11, this.ctx.settings.fontSize - 1);
    const rowH = Math.round(this.fs * 1.75), headH = Math.round(this.fs * 2.2);
    this.rowH = rowH; this.headH = headH;
    const cards = [];
    const byId = new Map();
    let total = 0;
    let truncated = false;
    const make = (v, p, label, parent) => {
      total++;
      if (cards.length >= MAX_CARDS) { truncated = true; return null; }
      const id = pathKey(p);
      const card = { id, path: p, label, parent, rows: [], kids: [], v };
      cards.push(card);
      byId.set(id, card);
      if (!isContainer(v)) {
        card.rows.push({ key: '', text: scalarText(v), type: typeOf(v), path: p, v, editable: true });
      } else {
        const all = this.childrenOf(v);
        const items = all.slice(0, MAX_ROWS);
        const open = !this.collapsed.has(id);
        for (const [k, x] of items) {
          const inl = inlineArray(x);
          const row = { key: k, isIdx: typeof k === 'number', path: [...p, k], v: x, editable: !isContainer(x) || !!inl, renamable: typeof k === 'string' };
          if (isContainer(x) && !inl) {
            const n = isArr(x) ? x.length : Object.keys(x).length;
            row.text = isArr(x) ? `[${n}]` : `{${n}}`;
            row.type = 'meta';
            row.childId = pathKey([...p, k]);
            row.shown = open || this.pinned.has(row.childId);
            if (row.shown) {
              const ch = make(x, [...p, k], typeof k === 'number' ? `${label}[${k}]` : String(k), card);
              if (ch) card.kids.push({ card: ch, rowIndex: card.rows.length });
            }
          } else {
            row.text = inl || scalarText(x);
            row.type = inl ? 'array' : typeOf(x);
          }
          card.rows.push(row);
        }
        if (all.length > items.length) card.rows.push({ key: '', text: `… +${all.length - items.length}`, type: 'meta' });
        card.open = open;
        card.hasKids = all.some(([, x]) => isContainer(x) && !inlineArray(x));
      }
      return card;
    };
    make(this.value, [], '$', null);
    // Dimensioni: sul telefono una scheda non supera la larghezza dello schermo
    const maxW = matchMedia('(max-width: 760px)').matches ? Math.max(220, window.innerWidth - 90) : 460;
    for (const c of cards) {
      let w = this.measure(c.label) + 60;
      for (const r of c.rows) {
        const keyW = r.key === '' ? 0 : this.measure(String(r.key) + ' : ');
        w = Math.max(w, keyW + Math.min(this.measure(r.text), 360) + (r.childId ? 64 : 44));
      }
      c.w = Math.min(Math.max(w, 150), maxW);
      c.h = headH + c.rows.length * rowH + 6;
    }
    // Colonne per profondita
    const colW = [];
    for (const c of cards) { const d = c.path.length; colW[d] = Math.max(colW[d] || 0, c.w); }
    const colX = [0];
    for (let d = 1; d < colW.length; d++) colX[d] = colX[d - 1] + (colW[d - 1] || 0) + 90;
    const GAP = 18;
    const place = (c, y0) => {
      c.x = colX[c.path.length];
      if (!c.kids.length) { c.y = y0; return y0 + c.h + GAP; }
      let y = y0;
      for (const k of c.kids) y = place(k.card, y);
      const first = c.kids[0].card, last = c.kids[c.kids.length - 1].card;
      const center = (first.y + last.y + last.h) / 2;
      c.y = Math.max(y0, center - c.h / 2);
      // Se la scheda genitore scende sotto i figli, sposta i figli
      if (c.y > y0 + 0.5 && c.y + c.h > y - GAP) return Math.max(y, c.y + c.h + GAP);
      return Math.max(y, c.y + c.h + GAP);
    };
    const bottom = cards.length ? place(cards[0], 0) : 0;
    this.cards = cards;
    this.byId = byId;
    this.bbox = { w: (colX[colX.length - 1] || 0) + (colW[colW.length - 1] || 0), h: bottom };
    this.note.textContent = truncated ? t('graphLimit', { n: cards.length, tot: total }) : '';
    this.draw();
  }

  draw() {
    const chain = new Set();
    if (this.highlight && this.byId.has(this.highlight)) {
      let c = this.byId.get(this.highlight);
      while (c) { chain.add(c.id); c = c.parent; }
    }
    const rowH = this.rowH, headH = this.headH;
    const html = [];
    for (const c of this.cards) {
      const hl = chain.has(c.id) ? ' hl' : '';
      const sel = this.highlight === c.id ? ' sel' : '';
      html.push(`<div class="gcard${hl}${sel}" data-id="${escH(c.id)}" style="left:${c.x}px;top:${c.y}px;width:${c.w}px;font-size:${this.fs}px">`);
      html.push(`<div class="gh" style="height:${headH}px"><span class="gl">${escH(c.label)}</span>${c.hasKids ? `<span class="gt${c.open ? ' open' : ''}" data-tog="1">${icon('chevron', 12)}</span>` : ''}</div>`);
      c.rows.forEach((r, ri) => {
        const key = r.key === '' ? '' : `<span class="${r.isIdx ? 't-index' : 't-key'}" data-key="1">${escH(r.key)}</span><span class="t-punc"> : </span>`;
        const link = r.childId ? ` data-child="${escH(r.childId)}"` : '';
        const tog = r.childId ? `<span class="gt rt${r.shown ? ' open' : ''}" data-rowtog="1">${icon('chevron', 11)}</span>` : '';
        const rsel = this.selRow && this.selRow.id === c.id && this.selRow.r === ri ? ' rsel' : '';
        const tip = r.editable ? t('graphRowHint') : '';
        html.push(`<div class="gr${r.childId ? ' glink' : ''}${r.editable ? ' ged' : ''}${rsel}"${link} data-r="${ri}" style="height:${rowH}px" title="${escH(tip)}">${key}<span class="gv t-${r.type}" title="${escH(r.text.length > 80 ? r.text : '')}">${escH(r.text)}</span>${tog}</div>`);
      });
      html.push('</div>');
    }
    this.cardsEl.innerHTML = html.join('');
    const W = this.bbox.w + 40, H = this.bbox.h + 40;
    this.svg.setAttribute('width', W);
    this.svg.setAttribute('height', H);
    const paths = [];
    for (const c of this.cards) {
      for (const k of c.kids) {
        const x1 = c.x + c.w, y1 = c.y + headH + k.rowIndex * rowH + rowH / 2;
        const x2 = k.card.x, y2 = k.card.y + headH / 2;
        const mx = (x1 + x2) / 2;
        const d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
        const hl = chain.has(k.card.id) ? ' hl' : '';
        paths.push(`<g data-to="${escH(k.card.id)}"><path class="ge-hit" d="${d}"/><path class="ge${hl}" d="${d}"/></g>`);
      }
    }
    this.svg.innerHTML = paths.join('');
    this.applyTransform();
  }

  onClick(e) {
    if (this.suppressClick) return;
    const cardEl = e.target.closest('.gcard');
    if (!cardEl) return;
    const id = cardEl.dataset.id;
    if (e.target.closest('[data-tog]')) {
      // Intestazione: apre o chiude tutti i figli della scheda
      if (this.collapsed.has(id)) this.collapsed.delete(id);
      else {
        this.collapsed.add(id);
        const c = this.byId.get(id);
        if (c) for (const r of c.rows) if (r.childId) this.pinned.delete(r.childId);
      }
      this.rebuild();
      return;
    }
    const row = e.target.closest('[data-child]');
    if (row) {
      const cid = row.dataset.child;
      const shown = this.byId.has(cid);
      if (e.target.closest('[data-rowtog]') && shown) {
        // Chiude solo questo figlio
        this.pinned.delete(cid);
        if (!this.collapsed.has(id)) {
          this.collapsed.add(id);
          const c = this.byId.get(id);
          if (c) for (const r of c.rows) if (r.childId && r.childId !== cid && this.byId.has(r.childId)) this.pinned.add(r.childId);
        }
        if (this.highlight === cid) this.highlight = id;
        this.rebuild();
        return;
      }
      if (!shown) { this.pinned.add(cid); this.rebuild(); }
      this.selectCard(cid, true);
      return;
    }
    const rowEl = e.target.closest('.gr[data-r]');
    if (rowEl) { this.selectRow(id, +rowEl.dataset.r); return; }
    this.selectCard(id, false);
  }

  // Seleziona una riga: Ctrl+C copia il valore, doppio clic o Invio lo modifica.
  selectRow(id, ri) {
    const c = this.byId.get(id);
    const row = c && c.rows[ri];
    if (!row || !row.path) return;
    this.selRow = { id, r: ri };
    this.highlight = id;
    this.ctx.onSelectPath(row.path);
    this.cardsEl.querySelectorAll('.gr.rsel').forEach(el => el.classList.remove('rsel'));
    this.rowEl(id, ri)?.classList.add('rsel');
    this.updateHighlight();
    this.vp.focus({ preventScroll: true });
  }

  rowEl(id, ri) {
    const card = [...this.cardsEl.querySelectorAll('.gcard')].find(el => el.dataset.id === id);
    return card ? card.querySelector(`.gr[data-r="${ri}"]`) : null;
  }

  // Aggiorna evidenziazione di schede e archi senza ridisegnare (non interrompe il doppio clic)
  updateHighlight() {
    const chain = new Set();
    let c = this.byId.get(this.highlight);
    while (c) { chain.add(c.id); c = c.parent; }
    this.cardsEl.querySelectorAll('.gcard').forEach(el => {
      el.classList.toggle('hl', chain.has(el.dataset.id));
      el.classList.toggle('sel', el.dataset.id === this.highlight);
    });
    this.svg.querySelectorAll('g[data-to]').forEach(g => g.querySelector('.ge')?.classList.toggle('hl', chain.has(g.dataset.to)));
  }

  valueText(v) {
    if (typeof v === 'string') return v;
    return isContainer(v) ? stringify(v, 0) : scalarText(v);
  }

  onKey(e) {
    if (e.target.tagName === 'INPUT' || !this.selRow) return;
    const c = this.byId.get(this.selRow.id);
    const row = c && c.rows[this.selRow.r];
    if (!row) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !String(window.getSelection() || '')) {
      e.preventDefault();
      this.ctx.copy(this.valueText(row.v));
    } else if ((e.key === 'Enter' || e.key === 'F2') && row.editable) {
      e.preventDefault();
      const el = this.rowEl(this.selRow.id, this.selRow.r);
      if (el) this.editRow(row, el.querySelector('.gv'), false);
    }
  }

  onDbl(e) {
    if (this.editing) return;
    const cardEl = e.target.closest('.gcard');
    const rowEl = e.target.closest('.gr[data-r]');
    if (!cardEl || !rowEl) return;
    const c = this.byId.get(cardEl.dataset.id);
    const row = c && c.rows[+rowEl.dataset.r];
    if (!row || !row.path) return;
    this.selectRow(c.id, +rowEl.dataset.r);
    if (e.target.closest('[data-key]') && row.renamable) this.editRow(row, rowEl.querySelector('[data-key]'), true);
    else if (row.editable) this.editRow(row, rowEl.querySelector('.gv'), false);
  }

  // Modifica in linea di un valore (o del nome della chiave)
  editRow(row, anchor, isKey) {
    if (!anchor) return;
    const initial = isKey ? row.key : this.valueText(row.v);
    const inp = document.createElement('input');
    inp.className = 'inline-edit gedit';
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
      const changed = commit && inp.value !== initial;
      if (changed && isKey) {
        if (inp.value) this.ctx.onEdit(renameKeyAt(this.value, row.path, inp.value));
      } else if (changed) {
        let nv;
        if (typeof row.v === 'string') nv = inp.value;
        else { try { nv = parse(inp.value.trim()); } catch { nv = inp.value; } }
        this.ctx.onEdit(setAt(this.value, row.path, nv));
      }
      if (!changed || this.pendingRebuild) { this.pendingRebuild = false; this.rebuild(); }
      this.vp.focus({ preventScroll: true });
    };
    inp.onkeydown = ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); else if (ev.key === 'Escape') finish(false); };
    inp.onblur = () => finish(true);
    inp.onpointerdown = ev => ev.stopPropagation();
  }

  selectCard(id, center) {
    this.highlight = id;
    const c = this.byId.get(id);
    if (c) this.ctx.onSelectPath(c.path);
    this.selRow = null;
    this.cardsEl.querySelectorAll('.gr.rsel').forEach(el => el.classList.remove('rsel'));
    this.updateHighlight();
    if (center && c) this.centerOn(c);
  }

  centerOn(c) {
    const vw = this.vp.clientWidth, vh = this.vp.clientHeight;
    const cx = (c.x + c.w / 2) * this.k + this.tx, cy = (c.y + c.h / 2) * this.k + this.ty;
    if (cx < 40 || cx > vw - 40 || cy < 40 || cy > vh - 40) {
      this.tx = vw / 2 - (c.x + c.w / 2) * this.k;
      this.ty = vh / 2 - (c.y + Math.min(c.h, vh / this.k) / 2) * this.k;
      this.applyTransform();
    }
  }

  fit() {
    if (!this.cards || !this.cards.length) return;
    this.stopZoomAnim();
    // Lascia libero lo spazio dei pulsanti a destra
    const vw = (this.vp.clientWidth || 800) - 56, vh = this.vp.clientHeight || 600;
    let k = Math.min(1.1, Math.max(0.05, Math.min((vw - 40) / (this.bbox.w || 1), (vh - 40) / (this.bbox.h || 1))));
    // Sul telefono il testo deve restare leggibile: meglio scorrere che rimpicciolire troppo
    if (matchMedia('(max-width: 760px)').matches) k = Math.max(k, 0.85);
    this.k = k;
    // Allineato a sinistra: il grafo cresce verso destra quando apri i nodi
    this.tx = 30;
    this.ty = Math.max(20, (vh - this.bbox.h * k) / 2);
    this.applyTransform();
  }

  reveal(path) {
    const id = pathKey(path);
    // Trova la scheda contenitore piu vicina
    let p = path.slice();
    for (let i = 1; i <= p.length; i++) this.pinned.add(pathKey(p.slice(0, i)));
    this.rebuild();
    while (p.length && !this.byId.has(pathKey(p))) p = p.slice(0, -1);
    this.selectCard(this.byId.has(id) ? id : pathKey(p), true);
  }

  destroy() {}
}

export { stringify };

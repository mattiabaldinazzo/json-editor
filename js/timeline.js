// Vista timeline: scegli un campo data, i nodi che lo contengono vengono ordinati nel tempo e raggruppati per periodo.
import { isArr, isObj, isContainer, scalarText, typeOf, pathToString, pathKey, stringify } from './jsonparse.js';
import { parseDateValue, bucketOf, bucketLabel, emptyBetween } from './dates.js';
import { icon } from './icons.js';
import { t, getLang } from './i18n.js';

const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PAGE = 300;

// Statistiche dei campi presenti negli oggetti: quante volte compaiono e quante volte sono date.
function scanFields(root) {
  const stats = new Map();
  const stack = [root];
  let visited = 0;
  while (stack.length && visited < 500000) {
    const v = stack.pop();
    visited++;
    if (isArr(v)) { for (let i = v.length - 1; i >= 0; i--) if (isContainer(v[i])) stack.push(v[i]); }
    else if (isObj(v)) {
      for (const k of Object.keys(v)) {
        const x = v[k];
        let s = stats.get(k);
        if (!s) { s = { key: k, count: 0, dates: 0 }; stats.set(k, s); }
        if (!isContainer(x)) {
          s.count++;
          if (s.count <= 400 || s.dates > 0) { if (parseDateValue(x, k)) s.dates++; }
        } else stack.push(x);
      }
    }
  }
  return [...stats.values()].filter(s => s.count > 0);
}

function collect(root, field) {
  const out = [];
  const walk = (v, p) => {
    if (isArr(v)) v.forEach((x, i) => { if (isContainer(x)) walk(x, [...p, i]); });
    else if (isObj(v)) {
      if (Object.prototype.hasOwnProperty.call(v, field) && !isContainer(v[field])) out.push({ path: p, obj: v, raw: v[field], ord: out.length });
      for (const k of Object.keys(v)) if (isContainer(v[k])) walk(v[k], [...p, k]);
    }
  };
  walk(root, []);
  return out;
}

export class TimelineView {
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.field = null;
    this.gran = 'auto';
    this.desc = false;
    this.showEmpty = true;
    this.limit = PAGE;
    // Campi mostrati nelle card, scelti per ogni campo data. Senza scelta: i primi 6.
    this.shown = new Map();
    el.innerHTML = `
      <div class="view-bar">
        <label class="lbl">${t('tlField')}</label><select class="tl-field"></select>
        <label class="lbl">${t('tlGran')}</label>
        <select class="tl-gran">
          <option value="auto">${t('tlAuto')}</option><option value="year">${t('tlYear')}</option>
          <option value="month">${t('tlMonth')}</option><option value="day">${t('tlDay')}</option>
        </select>
        <button class="ib tl-order" title="${t('tlOrderAsc')}">${icon('arrowDown')}</button>
        <label class="chk"><input type="checkbox" class="tl-empty" checked> ${t('tlEmpty')}</label>
        <div class="dd">
          <button class="btn sm tl-fields-btn" title="${t('tlFieldsHint')}">${icon('columns', 15)} ${t('tlFields')} <span class="tl-fields-n"></span></button>
          <div class="dd-menu tl-fields"></div>
        </div>
        <span class="view-info"></span>
      </div>
      <div class="tl-scroll"><div class="tl-body"></div></div>`;
    this.fieldSel = el.querySelector('.tl-field');
    this.granSel = el.querySelector('.tl-gran');
    this.orderBtn = el.querySelector('.tl-order');
    this.body = el.querySelector('.tl-body');
    this.info = el.querySelector('.view-info');
    this.fieldSel.onchange = () => { this.field = this.fieldSel.value || null; this.limit = PAGE; this.paint(); };
    this.granSel.onchange = () => { this.gran = this.granSel.value; this.paint(); };
    this.orderBtn.onclick = () => {
      this.desc = !this.desc;
      this.orderBtn.innerHTML = this.desc ? icon('arrowUp') : icon('arrowDown');
      this.orderBtn.title = this.desc ? t('tlOrderDesc') : t('tlOrderAsc');
      this.paint();
    };
    el.querySelector('.tl-empty').onchange = e => { this.showEmpty = e.target.checked; this.paint(); };
    this.fieldsMenu = el.querySelector('.tl-fields');
    this.fieldsBtn = el.querySelector('.tl-fields-btn');
    this.fieldsBtn.onclick = e => { e.stopPropagation(); this.fieldsMenu.classList.toggle('open'); if (this.fieldsMenu.classList.contains('open')) this.paintFieldsMenu(); };
    this.fieldsMenu.onclick = e => e.stopPropagation();
    document.addEventListener('click', e => { if (!e.target.closest('.dd')) this.fieldsMenu.classList.remove('open'); });
    this.body.addEventListener('click', e => {
      const more = e.target.closest('[data-more]');
      if (more) { this.limit += PAGE; this.paint(); return; }
      const card = e.target.closest('[data-p]');
      if (!card) return;
      const path = JSON.parse(card.dataset.p);
      this.selected = card.dataset.p;
      this.body.querySelectorAll('.tl-card.sel').forEach(c => c.classList.remove('sel'));
      card.classList.add('sel');
      if (e.target.closest('[data-open]')) this.ctx.revealInEditor(path);
      else this.ctx.onSelectPath(path);
    });
  }

  render(state) {
    if (!state.ok) { this.value = undefined; this.fieldSel.innerHTML = ''; this.info.textContent = ''; this.body.innerHTML = `<div class="view-msg">${escH(state.empty ? t('emptyForView') : t('invalidForView'))}</div>`; return; }
    this.value = state.value;
    const stats = scanFields(this.value);
    stats.sort((a, b) => (b.dates > 0) - (a.dates > 0) || b.dates - a.dates || b.count - a.count || a.key.localeCompare(b.key));
    this.stats = stats;
    const dateLike = stats.filter(s => s.dates > 0 && s.dates >= s.count * 0.5);
    if (!this.field || !stats.some(s => s.key === this.field)) {
      const pick = dateLike.find(s => s.count >= 2) || dateLike[0];
      this.field = pick ? pick.key : null;
    }
    const opt = s => `<option value="${escH(s.key)}"${s.key === this.field ? ' selected' : ''}>${escH(s.key)} (${s.count}${s.dates ? ', ' + t('tlDateLike') : ''})</option>`;
    const others = stats.filter(s => !dateLike.includes(s));
    this.fieldSel.innerHTML = `<option value="">${t('tlChoose')}</option>` +
      (dateLike.length ? `<optgroup label="${t('tlDateLike')}">${dateLike.map(opt).join('')}</optgroup>` : '') +
      (others.length ? `<optgroup label="${getLang() === 'en' ? 'Other fields' : 'Altri campi'}">${others.map(opt).join('')}</optgroup>` : '');
    this.paint();
  }

  paint() {
    if (this.value === undefined) return;
    if (!this.field) {
      this.info.textContent = '';
      this.body.innerHTML = `<div class="view-msg">${escH(t('tlNoField'))}</div>`;
      return;
    }
    const field = this.field;
    const items = collect(this.value, field).map(it => ({ ...it, d: parseDateValue(it.raw, field) }));
    // Campi disponibili per le card, nell'ordine in cui compaiono, con il numero di nodi che li hanno
    const counts = new Map();
    for (const it of items) for (const k of Object.keys(it.obj)) if (k !== field) counts.set(k, (counts.get(k) || 0) + 1);
    this.keys = [...counts.entries()].map(([key, count]) => ({ key, count }));
    this.visible = this.visibleKeys();
    this.fieldsBtn.querySelector('.tl-fields-n').textContent = `${[...this.visible].filter(k => counts.has(k)).length}/${this.keys.length}`;
    this.fieldsBtn.disabled = !this.keys.length;
    const ok = items.filter(i => i.d);
    const bad = items.filter(i => !i.d);
    // Granularita automatica: quella piu frequente tra i valori
    let gran = this.gran;
    if (gran === 'auto') {
      const cnt = { year: 0, month: 0, day: 0 };
      for (const i of ok) { if (i.d.gran === 'year') cnt.year++; else if (i.d.gran === 'month') cnt.month++; else if (i.d.gran !== 'monthOnly') cnt.day++; }
      gran = cnt.day >= cnt.month && cnt.day >= cnt.year ? 'day' : cnt.month >= cnt.year ? 'month' : 'year';
      // Molti giorni diversi su un arco lungo: raggruppa per mese
      if (gran === 'day') {
        const days = new Set(ok.filter(i => i.d.gran !== 'monthOnly').map(i => i.d.y * 10000 + i.d.m * 100 + i.d.d));
        const ys = ok.filter(i => i.d.gran !== 'monthOnly').map(i => i.d.y * 12 + i.d.m);
        if (days.size > 60 && ys.length && Math.max(...ys) - Math.min(...ys) > 3) gran = 'month';
      }
    }
    const dir = this.desc ? -1 : 1;
    ok.sort((a, b) => {
      const am = a.d.gran === 'monthOnly', bm = b.d.gran === 'monthOnly';
      if (am !== bm) return am ? 1 : -1;
      return dir * (a.d.key - b.d.key) || a.ord - b.ord;
    });
    const groups = [];
    const byId = new Map();
    for (const it of ok) {
      const b = bucketOf(it.d, gran);
      let g = byId.get(b.id);
      if (!g) { g = { ...b, items: [] }; byId.set(b.id, g); groups.push(g); }
      g.items.push(it);
    }
    // Il primo e l'ultimo gruppo datato per il riepilogo
    const dated = groups.filter(g => g.kind !== 'monthOnly');
    const lang = getLang();
    const sorted = dated.slice().sort((a, b) => a.sort - b.sort);
    this.info.textContent = ok.length
      ? (sorted.length ? t('tlSummary', { n: ok.length, f: field, a: bucketLabel(sorted[0], lang), b: bucketLabel(sorted[sorted.length - 1], lang) }) : t('tlNodes', { n: ok.length }))
      : t('tlNodes', { n: 0 });
    const html = ['<div class="tl-axis"></div>'];
    let shown = 0;
    let prev = null;
    let monthOnlyHeader = false;
    for (const g of groups) {
      if (shown >= this.limit) break;
      if (g.kind === 'monthOnly' && !monthOnlyHeader) {
        html.push(`<div class="tl-sep">${escH(t('tlMonthOnly'))}</div>`);
        monthOnlyHeader = true;
        prev = null;
      }
      if (this.showEmpty && prev && g.kind !== 'monthOnly') {
        const gaps = emptyBetween(prev, g, this.desc);
        if (gaps.length > 0 && gaps.length <= 240) for (const e of gaps) html.push(`<div class="tl-group empty"><div class="tl-dot"></div><div class="tl-label">${escH(bucketLabel(e, lang))}</div></div>`);
        else if (gaps.length > 240) html.push(`<div class="tl-group empty"><div class="tl-dot"></div><div class="tl-label">…</div></div>`);
      }
      prev = g;
      html.push(`<div class="tl-group"><div class="tl-dot"></div><div class="tl-label">${escH(bucketLabel(g, lang))} <span class="tl-count">${g.items.length}</span></div><div class="tl-cards">`);
      for (const it of g.items) {
        if (shown >= this.limit) break;
        shown++;
        html.push(this.card(it, field));
      }
      html.push('</div></div>');
    }
    if (shown < ok.length) html.push(`<button class="btn tl-more" data-more="1">${t('tlMore', { n: Math.min(PAGE, ok.length - shown) })}</button>`);
    if (bad.length) {
      html.push(`<div class="tl-sep warn">${escH(t('tlUnparsed'))} (${bad.length})</div><div class="tl-group"><div class="tl-cards">`);
      for (const it of bad.slice(0, 200)) html.push(this.card(it, field));
      html.push('</div></div>');
    }
    if (!ok.length && !bad.length) html.push(`<div class="view-msg">${escH(t('tlNoField'))}</div>`);
    this.body.innerHTML = html.join('');
  }

  visibleKeys() {
    const chosen = this.shown.get(this.field);
    if (chosen) return chosen;
    return new Set(this.keys.slice(0, 6).map(k => k.key));
  }

  paintFieldsMenu() {
    const vis = this.visibleKeys();
    const search = this.keys.length > 10 ? `<input type="search" class="tl-fields-q" placeholder="${t('tlFieldsSearch')}">` : '';
    this.fieldsMenu.innerHTML = `<div class="dd-actions"><button data-x="all">${t('showAll')}</button><button data-x="none">${t('hideAll')}</button></div>${search}<div class="tl-fields-list">` +
      this.keys.map((k, i) => `<label class="chk" data-k="${escH(k.key.toLowerCase())}"><input type="checkbox" data-i="${i}"${vis.has(k.key) ? ' checked' : ''}> <span class="t-key">${escH(k.key)}</span> <span class="t-meta">${k.count}</span></label>`).join('') + '</div>';
    const set = keys => { this.shown.set(this.field, new Set(keys)); this.paint(); };
    this.fieldsMenu.querySelector('[data-x=all]').onclick = () => { set(this.keys.map(k => k.key)); this.paintFieldsMenu(); };
    this.fieldsMenu.querySelector('[data-x=none]').onclick = () => { set([]); this.paintFieldsMenu(); };
    this.fieldsMenu.querySelectorAll('input[type=checkbox]').forEach(cb => {
      cb.onchange = () => {
        const next = new Set(this.visibleKeys());
        const k = this.keys[+cb.dataset.i].key;
        if (cb.checked) next.add(k); else next.delete(k);
        set(next);
      };
    });
    const q = this.fieldsMenu.querySelector('.tl-fields-q');
    if (q) {
      q.oninput = () => {
        const s = q.value.trim().toLowerCase();
        this.fieldsMenu.querySelectorAll('.tl-fields-list .chk').forEach(l => { l.hidden = !!s && !l.dataset.k.includes(s); });
      };
      q.focus();
    }
  }

  card(it, field) {
    const p = JSON.stringify(it.path);
    const sel = this.selected === p ? ' sel' : '';
    const vis = this.visible;
    // Campi scelti, nell'ordine generale dei campi; quelli nascosti diventano un contatore
    const present = Object.keys(it.obj).filter(k => k !== field);
    const hidden = present.filter(k => !vis.has(k)).length;
    const others = this.keys.map(k => k.key).filter(k => vis.has(k) && Object.prototype.hasOwnProperty.call(it.obj, k)).map(k => {
      const v = it.obj[k];
      const txt = isContainer(v) ? (isArr(v) ? `[${v.length}]` : `{${Object.keys(v).length}}`) : scalarText(v);
      const ty = isContainer(v) ? 'meta' : typeOf(v);
      return `<div class="tl-kv"><span class="t-key">${escH(k)}</span><span class="t-punc">: </span><span class="t-${ty}">${escH(txt.length > 80 ? txt.slice(0, 79) + '…' : txt)}</span></div>`;
    }).join('');
    const more = hidden ? `<div class="tl-kv t-meta">${(hidden === 1 ? t('tlHidden1') : t('tlHidden', { n: hidden }))}</div>` : '';
    return `<div class="tl-card${sel}" data-p="${escH(p)}">
      <div class="tl-ch"><span class="tl-date t-${typeOf(it.raw)}">${escH(scalarText(it.raw))}</span><span class="tl-path">${escH(pathToString(it.path))}</span>
      <button class="ib sm" data-open="1" title="${t('tlOpen')}">${icon('editor', 14)}</button></div>${others}${more}</div>`;
  }

  destroy() {}
}

export { stringify };

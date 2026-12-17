// Tour guidato alla prima apertura: evidenzia un elemento alla volta e attende il clic dove serve.
import { t } from './i18n.js';
import { icon } from './icons.js';

const DONE_KEY = 'json-editor.tour';

export function tourDone() {
  try { return localStorage.getItem(DONE_KEY) === '1'; } catch { return true; }
}

function markDone() {
  try { localStorage.setItem(DONE_KEY, '1'); } catch { /* ignora */ }
}

// Passaggi: target (selettore), testo, e "click" se bisogna cliccare il target per proseguire.
function steps() {
  return [
    { target: null, title: t('tourWelcomeTitle'), text: t('tourWelcome'), start: true },
    { target: '[data-pane=left] .pane-body', title: t('tourLeftTitle'), text: t('tourLeft') },
    { target: '[data-pane=left] .path-go', title: t('tourApplyTitle'), text: t('tourApply'), click: true },
    { target: '[data-pane=right] [data-view=tree]', title: t('viewTree'), text: t('tourClickTree'), click: true },
    { target: '[data-pane=right] .pane-body', title: t('viewTree'), text: t('tourTree') },
    { target: '[data-pane=right] [data-view=table]', title: t('viewTable'), text: t('tourClickTable'), click: true },
    { target: '[data-pane=right] .pane-body', title: t('viewTable'), text: t('tourTable') },
    { target: '[data-pane=right] [data-view=graph]', title: t('viewGraph'), text: t('tourClickGraph'), click: true },
    { target: '[data-pane=right] .pane-body', title: t('viewGraph'), text: t('tourGraph'), mobileText: t('tourGraphMobile') },
    { target: '[data-pane=right] [data-view=timeline]', title: t('viewTimeline'), text: t('tourClickTimeline'), click: true },
    { target: '[data-pane=right] .pane-body', title: t('viewTimeline'), text: t('tourTimeline') },
    { target: '[data-app=tour]', title: t('tourEndTitle'), text: t('tourEnd'), end: true },
  ];
}

export class Tour {
  constructor(app) {
    this.app = app;
  }

  start() {
    if (this.root) this.stop(false);
    const a = this.app;
    // Condizioni di partenza: due pannelli, niente confronto, editor visibili, divisore a meta
    if (a.comparing) a.toggleCompare(false);
    if (!a.settings.dual) { a.settings.dual = true; a.saveSettings(); }
    a.settings.split = 50;
    a.applyLayout();
    if (a.isMobile()) a.setMobilePane('left');
    a.left.setView('editor');
    a.right.setView('editor');
    a.left.pathIn.value = '';
    this.list = steps();
    this.i = 0;
    this.root = document.createElement('div');
    this.root.className = 'tour';
    this.root.innerHTML = `
      <div class="tour-block" data-b="t"></div><div class="tour-block" data-b="b"></div>
      <div class="tour-block" data-b="l"></div><div class="tour-block" data-b="r"></div>
      <div class="tour-hole"></div>
      <div class="tour-bubble" role="dialog" aria-live="polite"></div>`;
    document.body.appendChild(this.root);
    this.hole = this.root.querySelector('.tour-hole');
    this.bubble = this.root.querySelector('.tour-bubble');
    this.blocks = [...this.root.querySelectorAll('.tour-block')];
    this.onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); this.stop(true); } };
    document.addEventListener('keydown', this.onKey, true);
    this.show();
    const loop = () => { if (!this.root) return; this.place(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  stop(done) {
    cancelAnimationFrame(this.raf);
    document.removeEventListener('keydown', this.onKey, true);
    this.detachClick();
    this.root?.remove();
    this.root = null;
    if (done) markDone();
  }

  detachClick() {
    if (this.clickEl) this.clickEl.removeEventListener('click', this.clickFn, true);
    this.clickEl = null;
  }

  show() {
    this.detachClick();
    const s = this.list[this.i];
    const total = this.list.length - 1;
    if (s.end && this.app.isMobile()) s.text = t('tourEndMobile');
    if (s.mobileText && this.app.isMobile()) s.text = s.mobileText;
    const counter = s.start ? '' : `<span class="tour-n">${this.i} / ${total}</span>`;
    const buttons = s.start
      ? `<button class="btn" data-x="skip">${t('tourSkip')}</button><button class="btn primary" data-x="next">${t('tourStart')}</button>`
      : s.end
        ? `<button class="btn primary" data-x="finish">${t('tourFinish')}</button>`
        : `<button class="btn" data-x="skip">${t('tourSkip')}</button>${s.click ? `<span class="tour-wait">${icon('play', 12)} ${t('tourWaitClick')}</span>` : `<button class="btn primary" data-x="next">${t('tourNext')}</button>`}`;
    this.bubble.innerHTML = `<div class="tour-head"><strong>${s.title}</strong>${counter}</div><p>${s.text}</p><div class="tour-actions">${buttons}</div>`;
    this.bubble.querySelector('[data-x=skip]')?.addEventListener('click', () => this.stop(true));
    this.bubble.querySelector('[data-x=next]')?.addEventListener('click', () => this.next());
    this.bubble.querySelector('[data-x=finish]')?.addEventListener('click', () => this.stop(true));
    // Sul telefono si vede un pannello alla volta: mostra quello che contiene l'elemento
    const paneSel = s.target && /data-pane=(left|right)/.exec(s.target);
    if (paneSel && this.app.isMobile()) this.app.setMobilePane(paneSel[1]);
    this.target = s.target ? document.querySelector(s.target) : null;
    this.root.classList.toggle('clickable', !!s.click);
    this.root.classList.toggle('centered', !this.target);
    if (s.click && this.target) {
      this.clickEl = this.target;
      // Il clic arriva comunque al pulsante: il tour avanza subito dopo
      this.clickFn = () => setTimeout(() => this.next(), 120);
      this.clickEl.addEventListener('click', this.clickFn, true);
    }
    this.bubble.classList.remove('in');
    void this.bubble.offsetWidth;
    this.bubble.classList.add('in');
    this.place();
    (this.bubble.querySelector('.btn.primary') || this.bubble).focus?.();
  }

  next() {
    if (!this.root) return;
    this.i++;
    if (this.i >= this.list.length) { this.stop(true); return; }
    this.show();
  }

  place() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const pad = 6;
    let r = this.target ? this.target.getBoundingClientRect() : null;
    if (r && (r.width === 0 || r.height === 0)) r = null;
    const hole = r ? { x: r.left - pad, y: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 } : { x: vw / 2, y: vh / 2, w: 0, h: 0 };
    Object.assign(this.hole.style, { left: hole.x + 'px', top: hole.y + 'px', width: hole.w + 'px', height: hole.h + 'px', opacity: r ? 1 : 0 });
    // Quattro blocchi attorno al buco: fermano i clic fuori dall'elemento evidenziato
    const [bt, bb, bl, br] = this.blocks;
    Object.assign(bt.style, { left: 0, top: 0, width: vw + 'px', height: Math.max(0, hole.y) + 'px' });
    Object.assign(bb.style, { left: 0, top: hole.y + hole.h + 'px', width: vw + 'px', height: Math.max(0, vh - hole.y - hole.h) + 'px' });
    Object.assign(bl.style, { left: 0, top: hole.y + 'px', width: Math.max(0, hole.x) + 'px', height: hole.h + 'px' });
    Object.assign(br.style, { left: hole.x + hole.w + 'px', top: hole.y + 'px', width: Math.max(0, vw - hole.x - hole.w) + 'px', height: hole.h + 'px' });
    // Il buco accetta clic solo nei passaggi che li richiedono
    this.hole.style.pointerEvents = this.list[this.i].click ? 'none' : 'auto';
    // Fumetto: sotto, sopra, a destra, a sinistra, oppure dentro l'elemento se e molto grande
    const b = this.bubble;
    const bw = b.offsetWidth, bh = b.offsetHeight, gap = 14;
    let x, y, side;
    if (!r) { x = (vw - bw) / 2; y = (vh - bh) / 2; side = 'none'; }
    else if (hole.y + hole.h + gap + bh < vh - 8) { x = hole.x + hole.w / 2 - bw / 2; y = hole.y + hole.h + gap; side = 'top'; }
    else if (hole.y - gap - bh > 8) { x = hole.x + hole.w / 2 - bw / 2; y = hole.y - gap - bh; side = 'bottom'; }
    else if (hole.x + hole.w + gap + bw < vw - 8) { x = hole.x + hole.w + gap; y = hole.y + hole.h / 2 - bh / 2; side = 'left'; }
    else if (hole.x - gap - bw > 8) { x = hole.x - gap - bw; y = hole.y + hole.h / 2 - bh / 2; side = 'right'; }
    else { x = hole.x + hole.w / 2 - bw / 2; y = hole.y + hole.h - bh - 24; side = 'none'; }
    x = Math.min(Math.max(8, x), vw - bw - 8);
    y = Math.min(Math.max(8, y), vh - bh - 8);
    b.style.left = x + 'px';
    b.style.top = y + 'px';
    b.dataset.side = side;
    if (r) b.style.setProperty('--ax', Math.min(Math.max(16, hole.x + hole.w / 2 - x), bw - 16) + 'px');
    if (r) b.style.setProperty('--ay', Math.min(Math.max(16, hole.y + hole.h / 2 - y), bh - 16) + 'px');
  }
}

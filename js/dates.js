// Riconoscimento di date e periodi in formati comuni (italiani e internazionali).
import { RawNum } from './jsonparse.js';

const MONTHS = {
  gennaio: 1, gen: 1, january: 1, jan: 1,
  febbraio: 2, feb: 2, february: 2,
  marzo: 3, mar: 3, march: 3,
  aprile: 4, apr: 4, april: 4,
  maggio: 5, mag: 5, may: 5,
  giugno: 6, giu: 6, june: 6, jun: 6,
  luglio: 7, lug: 7, july: 7, jul: 7,
  agosto: 8, ago: 8, august: 8, aug: 8,
  settembre: 9, set: 9, sett: 9, september: 9, sep: 9, sept: 9,
  ottobre: 10, ott: 10, october: 10, oct: 10,
  novembre: 11, nov: 11, november: 11,
  dicembre: 12, dic: 12, december: 12, dec: 12,
};

const validYear = y => y >= 1000 && y <= 9999;
const validMonth = m => m >= 1 && m <= 12;
const validDay = d => d >= 1 && d <= 31;
const fullYear = y => (y < 100 ? 2000 + y : y);

// Valore ordinabile: anni*10000 + mese*100 + giorno, piu frazione per l'ora.
function mk(gran, y, m = 0, d = 0, ms = null) {
  const key = ms !== null ? ms : Date.UTC(y, Math.max(m, 1) - 1, Math.max(d, 1));
  return { gran, y, m, d, key, ms };
}

// gran: 'year' | 'month' | 'day' | 'time' | 'monthOnly'
export function parseDateValue(v, keyHint = '') {
  if (v instanceof RawNum) v = Number(v.raw);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    if (Number.isInteger(v)) {
      const hint = /mese|month|mm\b/i.test(keyHint);
      if (hint && validMonth(v)) return { gran: 'monthOnly', y: 0, m: v, d: 0, key: v, ms: null };
      if (v >= 1000 && v <= 9999 && /anno|year|yyyy/i.test(keyHint)) return mk('year', v);
      if (v >= 190001 && v <= 999912 && validMonth(v % 100)) return mk('month', Math.floor(v / 100), v % 100);
      if (v >= 19000101 && v <= 99991231) {
        const y = Math.floor(v / 10000), m = Math.floor(v / 100) % 100, d = v % 100;
        if (validMonth(m) && validDay(d)) return mk('day', y, m, d);
      }
    }
    if (v > 1e11 && v < 1e14) { const dt = new Date(v); return mk('time', dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), v); }
    if (v > 1e8 && v < 1e11 && /data|date|time|ts|_at$|quando|giorno/i.test(keyHint)) { const dt = new Date(v * 1000); return mk('time', dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), v * 1000); }
    return null;
  }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > 40) return null;
  let m;

  if ((m = /^(\d{4})$/.exec(s))) { const y = +m[1]; return validYear(y) ? mk('year', y) : null; }
  if ((m = /^(\d{4})[-/.](\d{1,2})$/.exec(s))) { const y = +m[1], mo = +m[2]; return validMonth(mo) ? mk('month', y, mo) : null; }
  if ((m = /^(\d{1,2})[-/.](\d{4})$/.exec(s))) { const y = +m[2], mo = +m[1]; return validMonth(mo) ? mk('month', y, mo) : null; }
  if ((m = /^(\d{4})(\d{2})$/.exec(s))) { const y = +m[1], mo = +m[2]; return validMonth(mo) && y >= 1900 ? mk('month', y, mo) : null; }
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) { const y = +m[1], mo = +m[2], d = +m[3]; return validMonth(mo) && validDay(d) ? mk('day', y, mo, d) : null; }
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/.exec(s))) {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (!validMonth(mo) || !validDay(d)) return null;
    if (s.length > m[0].length) {
      const t = Date.parse(s.replace(' ', 'T'));
      if (!Number.isNaN(t)) return mk('time', y, mo, d, t);
    }
    return mk('day', y, mo, d);
  }
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:$|\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)/.exec(s))) {
    let a = +m[1], b = +m[2];
    const y = fullYear(+m[3]);
    let d = a, mo = b;
    if (b > 12 && a <= 12) { d = b; mo = a; }
    if (!validMonth(mo) || !validDay(d)) return null;
    if (m[4]) return mk('time', y, mo, d, Date.UTC(y, mo - 1, d, +m[4], +m[5], +(m[6] || 0)));
    return mk('day', y, mo, d);
  }
  // Nomi dei mesi: "marzo", "marzo 2024", "mar-24", "15 marzo 2024", "March 2024"
  if ((m = /^(?:(\d{1,2})\s+)?([a-zA-Zà-ú]+)\.?(?:[\s\-/,]+(\d{2}|\d{4}))?$/.exec(s))) {
    const mo = MONTHS[m[2].toLowerCase()];
    if (!mo) return null;
    if (!m[3]) return m[1] ? null : { gran: 'monthOnly', y: 0, m: mo, d: 0, key: mo, ms: null };
    const y = fullYear(+m[3]);
    if (m[1]) { const d = +m[1]; return validDay(d) ? mk('day', y, mo, d) : null; }
    return mk('month', y, mo);
  }
  if ((m = /^([a-zA-Z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s))) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo) return mk('day', +m[3], mo, +m[2]);
  }
  if ((m = /^[Qq]([1-4])[\s\-/]*(\d{4})$/.exec(s)) || (m = /^(\d{4})[\s\-/]*[Qq]([1-4])$/.exec(s))) {
    const q = s.toUpperCase().startsWith('Q') ? +m[1] : +m[2];
    const y = s.toUpperCase().startsWith('Q') ? +m[2] : +m[1];
    return mk('month', y, (q - 1) * 3 + 1);
  }
  // Ultima risorsa: formati riconosciuti dal browser, solo se c'e un anno a 4 cifre.
  if (/\d{4}/.test(s) && /[a-zA-Z]/.test(s) && s.length >= 8) {
    const t = Date.parse(s);
    if (!Number.isNaN(t)) { const dt = new Date(t); return mk('time', dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), t); }
  }
  return null;
}

// Chiave e etichetta del gruppo per una data granularita.
export function bucketOf(p, gran) {
  if (p.gran === 'monthOnly') return { id: 'm' + String(p.m).padStart(2, '0'), sort: p.m, y: 0, m: p.m, d: 0, kind: 'monthOnly' };
  if (gran === 'year' || p.gran === 'year') return { id: 'y' + p.y, sort: p.y * 10000, y: p.y, m: 0, d: 0, kind: 'year' };
  if (gran === 'month' || p.gran === 'month') return { id: 'y' + p.y + 'm' + p.m, sort: p.y * 10000 + p.m * 100, y: p.y, m: p.m, d: 0, kind: 'month' };
  return { id: 'y' + p.y + 'm' + p.m + 'd' + p.d, sort: p.y * 10000 + p.m * 100 + p.d, y: p.y, m: p.m, d: p.d, kind: 'day' };
}

export function bucketLabel(b, lang) {
  const s = rawLabel(b, lang);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function rawLabel(b, lang) {
  const loc = lang === 'en' ? 'en-GB' : 'it-IT';
  if (b.kind === 'monthOnly') return new Intl.DateTimeFormat(loc, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, b.m - 1, 1)));
  if (b.kind === 'year') return String(b.y);
  if (b.kind === 'month') return new Intl.DateTimeFormat(loc, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(b.y, b.m - 1, 1)));
  return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(b.y, b.m - 1, b.d)));
}

// Periodi vuoti tra due gruppi consecutivi (solo per mesi e anni).
export function emptyBetween(a, b, desc) {
  const out = [];
  if (a.kind !== b.kind) return out;
  const lo = desc ? b : a, hi = desc ? a : b;
  if (a.kind === 'month') {
    let y = lo.y, m = lo.m + 1;
    if (m > 12) { m = 1; y++; }
    while (y < hi.y || (y === hi.y && m < hi.m)) {
      out.push({ id: 'y' + y + 'm' + m, y, m, d: 0, kind: 'month', empty: true });
      m++; if (m > 12) { m = 1; y++; }
      if (out.length > 600) break;
    }
  } else if (a.kind === 'year') {
    for (let y = lo.y + 1; y < hi.y && out.length < 600; y++) out.push({ id: 'y' + y, y, m: 0, d: 0, kind: 'year', empty: true });
  }
  return desc ? out.reverse() : out;
}

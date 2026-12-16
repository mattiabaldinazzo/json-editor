// Trasformazioni del documento: formatta, minimizza, JSON annidato, stringa, escape, ordinamento.
import { parse, stringify, isArr, isObj, tryParse } from './jsonparse.js';

export function indentUnit(settings) {
  return settings.indent === 'tab' ? '\t' : Number(settings.indent) || 2;
}

// Converte ricorsivamente le stringhe che contengono oggetti o array JSON.
export function deepParse(v, depth = 0) {
  if (depth > 50) return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
      const r = tryParse(s, { jsonc: false });
      if (r.ok) return deepParse(r.value, depth + 1);
    }
    return v;
  }
  if (isArr(v)) return v.map(x => deepParse(x, depth + 1));
  if (isObj(v)) {
    const o = {};
    for (const k of Object.keys(v)) o[k] = deepParse(v[k], depth + 1);
    return o;
  }
  return v;
}

export function sortKeysDeep(v) {
  if (isArr(v)) return v.map(sortKeysDeep);
  if (isObj(v)) {
    const o = {};
    for (const k of Object.keys(v).sort((a, b) => a.localeCompare(b))) o[k] = sortKeysDeep(v[k]);
    return o;
  }
  return v;
}

export function formatText(text, settings) {
  let v = parse(text, { jsonc: settings.jsonc });
  if (settings.deepOnFormat) v = deepParse(v);
  return stringify(v, indentUnit(settings));
}

export function minifyText(text, settings) {
  return stringify(parse(text, { jsonc: settings.jsonc }), 0);
}

export function deepParseText(text, settings) {
  return stringify(deepParse(parse(text, { jsonc: settings.jsonc })), indentUnit(settings));
}

export function sortKeysText(text, settings) {
  return stringify(sortKeysDeep(parse(text, { jsonc: settings.jsonc })), indentUnit(settings));
}

// Trasforma il documento in una stringa JSON (con escape), partendo dalla versione minimizzata se valida.
export function stringifyText(text, settings) {
  const r = tryParse(text, { jsonc: settings.jsonc });
  const src = r.ok ? stringify(r.value, 0) : text;
  return JSON.stringify(src);
}

// Inverso: da stringa JSON con escape al contenuto, formattato se e JSON.
export function unescapeText(text, settings) {
  const s = text.trim();
  let inner;
  if (s.startsWith('"') && s.endsWith('"')) {
    const r = tryParse(s, {});
    if (!r.ok || typeof r.value !== 'string') throw new Error('notString');
    inner = r.value;
  } else {
    try { inner = JSON.parse('"' + s.replace(/(^|[^\\])"/g, '$1\\"').replace(/\n/g, '\\n') + '"'); }
    catch { throw new Error('notString'); }
  }
  const r2 = tryParse(inner, { jsonc: settings.jsonc });
  return r2.ok ? stringify(r2.value, indentUnit(settings)) : inner;
}

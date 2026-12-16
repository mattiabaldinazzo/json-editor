// Parser JSON/JSONC senza perdita di precisione numerica e serializzatore coerente.

// Numero il cui testo originale non coincide con la forma canonica di JS
// (interi oltre 2^53, decimali molto precisi, 1.0, 1e3...).
// Le proprieta non sono enumerabili: le librerie esterne lo vedono come oggetto vuoto,
// ma i confronti numerici funzionano grazie a valueOf().
export class RawNum {
  constructor(raw) {
    Object.defineProperty(this, 'raw', { value: raw, enumerable: false });
  }
  valueOf() { return Number(this.raw); }
  toString() { return this.raw; }
  toJSON() { return Number(this.raw); }
}

export const isNum = v => typeof v === 'number' || v instanceof RawNum;
export const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof RawNum);
export const isArr = Array.isArray;
export const isContainer = v => isArr(v) || isObj(v);

export function typeOf(v) {
  if (v === null) return 'null';
  if (isArr(v)) return 'array';
  if (isNum(v)) return 'number';
  if (isObj(v)) return 'object';
  return typeof v;
}

export class ParseError extends Error {
  constructor(message, offset, text) {
    super(message);
    this.offset = offset;
    const before = text.slice(0, offset);
    const nl = before.lastIndexOf('\n');
    this.line = (before.match(/\n/g) || []).length + 1;
    this.col = offset - nl;
  }
}

const NUM_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

function makeNumber(raw) {
  const n = Number(raw);
  if (String(n) === raw) return n;
  return new RawNum(raw);
}

// opts.jsonc: ammette commenti // e /* */ e virgole finali.
// opts.ast: invece dei valori restituisce un albero di nodi con posizioni.
export function parse(text, opts = {}) {
  const jsonc = !!opts.jsonc;
  const wantAst = !!opts.ast;
  let i = 0;
  const n = text.length;

  const fail = (msg, at = i) => { throw new ParseError(msg, at, text); };

  function ws() {
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) { i++; continue; }
      if (c === 0xfeff && i === 0) { i++; continue; }
      if (jsonc && c === 47) {
        const d = text.charCodeAt(i + 1);
        if (d === 47) { const e = text.indexOf('\n', i); i = e < 0 ? n : e + 1; continue; }
        if (d === 42) { const e = text.indexOf('*/', i + 2); if (e < 0) fail('Commento non chiuso'); i = e + 2; continue; }
      }
      return;
    }
  }

  function str() {
    const start = i;
    i++;
    let hasEscape = false;
    for (;;) {
      const c = text.charCodeAt(i);
      if (i >= n) fail('Stringa non chiusa', start);
      if (c === 34) break;
      if (c === 92) { hasEscape = true; i += 2; continue; }
      if (c < 32) fail('Carattere di controllo non ammesso nella stringa');
      i++;
    }
    i++;
    const slice = text.slice(start, i);
    if (!hasEscape) return slice.slice(1, -1);
    try { return JSON.parse(slice); } catch { fail('Sequenza di escape non valida', start); }
  }

  function value() {
    ws();
    const c = text[i];
    const start = i;
    if (c === '{') {
      i++;
      const obj = wantAst ? null : {};
      const props = wantAst ? [] : null;
      ws();
      if (text[i] === '}') { i++; return wantAst ? { type: 'object', start, end: i, props } : obj; }
      for (;;) {
        ws();
        if (text[i] !== '"') {
          if (jsonc && text[i] === '}' ) { i++; break; }
          fail('Attesa una chiave tra virgolette');
        }
        const kStart = i;
        const key = str();
        const kEnd = i;
        ws();
        if (text[i] !== ':') fail('Attesi i due punti ":"');
        i++;
        const v = value();
        if (wantAst) props.push({ key, kStart, kEnd, node: v });
        else if (key === '__proto__') Object.defineProperty(obj, key, { value: v, enumerable: true, writable: true, configurable: true });
        else obj[key] = v;
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; break; }
        fail('Attesa "," oppure "}"');
      }
      return wantAst ? { type: 'object', start, end: i, props } : obj;
    }
    if (c === '[') {
      i++;
      const arr = [];
      ws();
      if (text[i] === ']') { i++; return wantAst ? { type: 'array', start, end: i, items: arr } : arr; }
      for (;;) {
        ws();
        if (jsonc && text[i] === ']') { i++; break; }
        arr.push(value());
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; break; }
        fail('Attesa "," oppure "]"');
      }
      return wantAst ? { type: 'array', start, end: i, items: arr } : arr;
    }
    if (c === '"') {
      const s = str();
      return wantAst ? { type: 'string', start, end: i, value: s } : s;
    }
    if (c === 't' && text.startsWith('true', i)) { i += 4; return wantAst ? { type: 'boolean', start, end: i } : true; }
    if (c === 'f' && text.startsWith('false', i)) { i += 5; return wantAst ? { type: 'boolean', start, end: i } : false; }
    if (c === 'n' && text.startsWith('null', i)) { i += 4; return wantAst ? { type: 'null', start, end: i } : null; }
    NUM_RE.lastIndex = i;
    const m = NUM_RE.exec(text);
    if (m) {
      i += m[0].length;
      return wantAst ? { type: 'number', start, end: i } : makeNumber(m[0]);
    }
    if (i >= n) fail('Fine del testo inattesa');
    fail('Valore non valido');
  }

  ws();
  if (i >= n) fail('Documento vuoto');
  const result = value();
  ws();
  if (i < n) fail('Testo in eccesso dopo il valore JSON');
  return result;
}

export function tryParse(text, opts) {
  try { return { ok: true, value: parse(text, opts) }; }
  catch (e) { return { ok: false, error: e }; }
}

// indent: numero di spazi, '\t', oppure '' / 0 per minimizzare.
export function stringify(value, indent = 2, opts = {}) {
  const unit = typeof indent === 'number' ? ' '.repeat(indent) : (indent || '');
  const sortKeys = !!opts.sortKeys;
  const out = [];
  function w(v, cur) {
    if (v === null || v === undefined) { out.push('null'); return; }
    if (v instanceof RawNum) { out.push(v.raw); return; }
    const t = typeof v;
    if (t === 'number') { out.push(Number.isFinite(v) ? String(v) : 'null'); return; }
    if (t === 'boolean') { out.push(v ? 'true' : 'false'); return; }
    if (t === 'string') { out.push(JSON.stringify(v)); return; }
    if (t === 'bigint') { out.push(v.toString()); return; }
    const next = cur + unit;
    const nl = unit ? '\n' : '';
    const sep = unit ? ': ' : ':';
    if (Array.isArray(v)) {
      if (!v.length) { out.push('[]'); return; }
      out.push('[' + nl);
      for (let k = 0; k < v.length; k++) {
        out.push(next);
        w(v[k], next);
        if (k < v.length - 1) out.push(',');
        out.push(nl);
      }
      out.push(cur + ']');
      return;
    }
    if (v instanceof Date) { out.push(JSON.stringify(v.toISOString())); return; }
    let keys = Object.keys(v);
    if (sortKeys) keys = keys.sort((a, b) => a.localeCompare(b));
    if (!keys.length) { out.push('{}'); return; }
    out.push('{' + nl);
    keys.forEach((k, idx) => {
      out.push(next + JSON.stringify(k) + sep);
      w(v[k], next);
      if (idx < keys.length - 1) out.push(',');
      out.push(nl);
    });
    out.push(cur + '}');
  }
  w(value, '');
  return out.join('');
}

// Rappresentazione breve di un valore scalare per le viste.
export function scalarText(v) {
  if (v === null) return 'null';
  if (v instanceof RawNum) return v.raw;
  if (typeof v === 'string') return JSON.stringify(v);
  return String(v);
}

export function preview(v, max = 60) {
  const s = isContainer(v) ? stringify(v, 0) : scalarText(v);
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function countNodes(v, limit = Infinity) {
  let c = 0;
  const stack = [v];
  while (stack.length && c < limit) {
    const x = stack.pop();
    c++;
    if (isArr(x)) for (const y of x) stack.push(y);
    else if (isObj(x)) for (const k in x) stack.push(x[k]);
  }
  return c;
}

// ---------- Percorsi ----------
// Un percorso e un array di segmenti: stringhe (chiavi) o numeri (indici).

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
export function pathToString(path) {
  let s = '$';
  for (const seg of path) {
    if (typeof seg === 'number') s += '[' + seg + ']';
    else if (IDENT.test(seg)) s += '.' + seg;
    else s += "['" + seg.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "']";
  }
  return s;
}

export function pathKey(path) { return JSON.stringify(path); }

export function getAt(root, path) {
  let v = root;
  for (const seg of path) {
    if (v == null || typeof v !== 'object') return undefined;
    v = v[seg];
  }
  return v;
}

// Restituisce una copia con il valore sostituito (copia solo i nodi del percorso).
export function setAt(root, path, value) {
  if (!path.length) return value;
  const [h, ...rest] = path;
  const copy = isArr(root) ? root.slice() : Object.assign({}, root);
  copy[h] = setAt(root[h], rest, value);
  return copy;
}

export function renameKeyAt(root, path, newKey) {
  const parentPath = path.slice(0, -1);
  const oldKey = path[path.length - 1];
  const parent = getAt(root, parentPath);
  if (!isObj(parent) || oldKey === newKey) return root;
  const np = {};
  for (const k of Object.keys(parent)) {
    if (k === oldKey) np[newKey] = parent[k];
    else if (k !== newKey) np[k] = parent[k];
  }
  return setAt(root, parentPath, np);
}

export function deleteAt(root, path) {
  const parentPath = path.slice(0, -1);
  const last = path[path.length - 1];
  const parent = getAt(root, parentPath);
  let np;
  if (isArr(parent)) { np = parent.slice(); np.splice(last, 1); }
  else if (isObj(parent)) { np = Object.assign({}, parent); delete np[last]; }
  else return root;
  return setAt(root, parentPath, np);
}

// ---------- AST: posizioni nel testo ----------

export function astNodeAt(ast, path) {
  let node = ast;
  let keyRange = null;
  for (const seg of path) {
    if (!node) return null;
    if (node.type === 'object') {
      const p = node.props.find(pp => pp.key === seg);
      if (!p) return null;
      keyRange = [p.kStart, p.kEnd];
      node = p.node;
    } else if (node.type === 'array') {
      node = node.items[seg];
      keyRange = null;
    } else return null;
  }
  return node ? { node, keyRange } : null;
}

// Percorso del valore che contiene l'offset dato.
export function pathAtOffset(ast, offset) {
  const path = [];
  let node = ast;
  outer: while (node) {
    if (node.type === 'object') {
      for (const p of node.props) {
        if (offset >= p.kStart && offset <= p.node.end) {
          path.push(p.key);
          node = p.node;
          continue outer;
        }
      }
      break;
    }
    if (node.type === 'array') {
      for (let k = 0; k < node.items.length; k++) {
        const it = node.items[k];
        if (offset >= it.start && offset <= it.end) { path.push(k); node = it; continue outer; }
      }
      break;
    }
    break;
  }
  return path;
}

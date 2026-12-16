// Percorsi semplici ($.a.b[0]['c d']) e query JSONPath complete.
import { JSONPath } from '../vendor/jsonpath-plus/jsonpath-plus.esm.min.js';
import { getAt } from './jsonparse.js';

// Restituisce l'array di segmenti, oppure null se il percorso non e semplice.
export function parseSimplePath(s) {
  s = s.trim();
  if (!s.startsWith('$')) {
    if (!s) return null;
    s = '$' + (s.startsWith('[') ? '' : '.') + s;
  }
  const segs = [];
  let i = 1;
  while (i < s.length) {
    if (s[i] === '.') {
      const m = /^[A-Za-z_$À-￿][\w$À-￿-]*/.exec(s.slice(i + 1));
      if (!m) return null;
      segs.push(m[0]);
      i += 1 + m[0].length;
    } else if (s[i] === '[') {
      const rest = s.slice(i);
      let m;
      if ((m = /^\[(\d+)\]/.exec(rest))) { segs.push(+m[1]); i += m[0].length; }
      else if ((m = /^\['((?:[^'\\]|\\.)*)'\]/.exec(rest)) || (m = /^\["((?:[^"\\]|\\.)*)"\]/.exec(rest))) {
        segs.push(m[1].replace(/\\(.)/g, '$1'));
        i += m[0].length;
      } else return null;
    } else return null;
  }
  return segs;
}

// Esegue la query. Restituisce { value, count } oppure lancia un errore.
export function runQuery(root, expr) {
  const simple = parseSimplePath(expr);
  if (simple) {
    const v = getAt(root, simple);
    return { value: v, count: v === undefined ? 0 : 1, simple: true };
  }
  const res = JSONPath({ path: expr.trim().startsWith('$') ? expr.trim() : '$' + expr.trim(), json: root, wrap: true, eval: 'safe' });
  return { value: res, count: res.length, simple: false };
}

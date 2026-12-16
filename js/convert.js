// Importazione ed esportazione nei formati tabellari e strutturati.
import { parse, stringify, RawNum, isArr, isObj, isContainer } from './jsonparse.js';
import { readXlsx, writeXlsx } from './xlsx.js';
import JSON5 from '../vendor/json5/json5.min.mjs';
import { load as yamlLoad, dump as yamlDump, CORE_SCHEMA } from '../vendor/js-yaml/js-yaml.mjs';

// ---------- utilita tabellari ----------

const NUM_LIT = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function inferScalar(s) {
  if (s === '') return '';
  if (NUM_LIT.test(s)) { const n = Number(s); return String(n) === s ? n : new RawNum(s); }
  const l = s.toLowerCase();
  if (l === 'true') return true;
  if (l === 'false') return false;
  if (l === 'null') return null;
  return s;
}

export function flatten(obj, prefix = '', out = {}) {
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const key = prefix ? prefix + '.' + k : k;
    if (isObj(v) && Object.keys(v).length) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

// Righe tabellari a partire da qualunque valore.
export function toRecords(value, doFlatten = true) {
  let items;
  if (isArr(value)) items = value;
  else if (isObj(value)) {
    const vals = Object.values(value);
    if (vals.length && vals.every(isArr)) items = vals.length === 1 ? vals[0] : [value];
    else items = [value];
  } else items = [value];
  const recs = items.map(it => isObj(it) ? (doFlatten ? flatten(it) : it) : { value: it });
  const cols = [];
  const seen = new Set();
  for (const r of recs) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
  return { cols, recs };
}

export function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof RawNum) return v.raw;
  if (isContainer(v)) return stringify(v, 0);
  return String(v);
}

// ---------- CSV ----------

export function parseCsv(text, delimiter) {
  text = text.replace(/^﻿/, '');
  if (!delimiter) {
    const first = text.slice(0, text.indexOf('\n') > 0 ? text.indexOf('\n') : 2000);
    const cands = [',', ';', '\t', '|'];
    delimiter = cands.reduce((best, d) => (first.split(d).length > first.split(best).length ? d : best), ',');
  }
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"' && field === '') q = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rowsToObjects(rows);
}

function rowsToObjects(rows, infer = true) {
  if (!rows.length) return [];
  const head = rows[0].map((h, i) => (h === null || h === undefined || String(h).trim() === '' ? 'col' + (i + 1) : String(h).trim()));
  return rows.slice(1).map(r => {
    const o = {};
    head.forEach((h, i) => {
      const v = r[i];
      o[h] = v === undefined ? null : (infer && typeof v === 'string' ? inferScalar(v) : v);
    });
    return o;
  });
}

function csvEscape(s, d) {
  return /["\n\r]/.test(s) || s.includes(d) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(value, delimiter = ',') {
  const { cols, recs } = toRecords(value);
  const lines = [cols.map(c => csvEscape(c, delimiter)).join(delimiter)];
  for (const r of recs) lines.push(cols.map(c => csvEscape(cellText(r[c]), delimiter)).join(delimiter));
  return lines.join('\r\n');
}

// ---------- Markdown ----------

function splitMdRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n'));
}

export function parseMarkdown(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const rows = [splitMdRow(lines[i])];
      let j = i + 2;
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) { rows.push(splitMdRow(lines[j])); j++; }
      tables.push(rowsToObjects(rows));
      i = j;
    }
  }
  if (!tables.length) throw new Error('Nessuna tabella Markdown trovata');
  return tables.length === 1 ? tables[0] : tables;
}

export function toMarkdown(value) {
  const { cols, recs } = toRecords(value);
  const esc = s => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  const out = ['| ' + cols.map(esc).join(' | ') + ' |', '| ' + cols.map(() => '---').join(' | ') + ' |'];
  for (const r of recs) out.push('| ' + cols.map(c => esc(cellText(r[c]))).join(' | ') + ' |');
  return out.join('\n');
}

// ---------- SQL ----------

export function parseSql(text) {
  const tables = {};
  const re = /INSERT\s+INTO\s+([`"\[]?[\w.]+[`"\]]?)\s*(\(([^)]*)\))?\s*VALUES\s*/gi;
  let m;
  while ((m = re.exec(text))) {
    const table = m[1].replace(/[`"\[\]]/g, '');
    const cols = m[3] ? m[3].split(',').map(c => c.trim().replace(/[`"\[\]]/g, '')) : null;
    let i = re.lastIndex;
    const rows = tables[table] || (tables[table] = []);
    for (;;) {
      while (/\s/.test(text[i])) i++;
      if (text[i] !== '(') break;
      i++;
      const vals = [];
      for (;;) {
        while (/\s/.test(text[i])) i++;
        if (text[i] === "'") {
          let s = '';
          i++;
          for (;;) {
            if (i >= text.length) break;
            if (text[i] === '\\') { const n = text[i + 1]; s += n === 'n' ? '\n' : n === 't' ? '\t' : n; i += 2; continue; }
            if (text[i] === "'") { if (text[i + 1] === "'") { s += "'"; i += 2; continue; } i++; break; }
            s += text[i++];
          }
          vals.push(s);
        } else {
          let j = i;
          while (j < text.length && text[j] !== ',' && text[j] !== ')') j++;
          const tok = text.slice(i, j).trim();
          const up = tok.toUpperCase();
          vals.push(up === 'NULL' ? null : up === 'TRUE' ? true : up === 'FALSE' ? false : inferScalar(tok));
          i = j;
        }
        while (/\s/.test(text[i])) i++;
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ')') { i++; break; }
        throw new Error('SQL non riconosciuto vicino a: ' + text.slice(i, i + 30));
      }
      const o = {};
      vals.forEach((v, k) => { o[cols ? cols[k] ?? 'col' + (k + 1) : 'col' + (k + 1)] = v; });
      rows.push(o);
      while (/\s/.test(text[i])) i++;
      if (text[i] === ',') { i++; continue; }
      break;
    }
    re.lastIndex = i;
  }
  const names = Object.keys(tables);
  if (!names.length) throw new Error('Nessuna istruzione INSERT trovata');
  return names.length === 1 ? tables[names[0]] : tables;
}

export function toSql(value, table = 'dati') {
  const { cols, recs } = toRecords(value);
  const q = id => '"' + id.replace(/"/g, '""') + '"';
  const lit = v => {
    if (v === null || v === undefined) return 'NULL';
    if (v instanceof RawNum) return v.raw;
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return "'" + cellText(v).replace(/'/g, "''") + "'";
  };
  const out = [];
  for (let i = 0; i < recs.length; i += 500) {
    const chunk = recs.slice(i, i + 500);
    out.push(`INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES\n` + chunk.map(r => '  (' + cols.map(c => lit(r[c])).join(', ') + ')').join(',\n') + ';');
  }
  return out.join('\n\n');
}

// ---------- XML ----------

function xmlNodeToJson(el) {
  const o = {};
  for (const a of Array.from(el.attributes || [])) o['@' + a.name] = a.value;
  let text = '';
  let hasChildEl = false;
  for (const ch of Array.from(el.childNodes)) {
    if (ch.nodeType === 1) {
      hasChildEl = true;
      const v = xmlNodeToJson(ch);
      const k = ch.nodeName;
      // xmlNodeToJson non restituisce mai array: un array qui indica elementi ripetuti.
      if (Object.prototype.hasOwnProperty.call(o, k)) { if (Array.isArray(o[k])) o[k].push(v); else o[k] = [o[k], v]; }
      else o[k] = v;
    } else if (ch.nodeType === 3 || ch.nodeType === 4) text += ch.nodeValue;
  }
  text = text.trim();
  const keys = Object.keys(o);
  if (!keys.length) return text === '' ? null : text;
  if (text) o['#text'] = text;
  return o;
}

export function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error(err.textContent.split('\n')[0]);
  const root = doc.documentElement;
  return { [root.nodeName]: xmlNodeToJson(root) };
}

const xmlEsc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const xmlName = k => {
  let n = String(k).replace(/[^\w.\-:]/g, '_');
  if (!/^[A-Za-z_]/.test(n)) n = '_' + n;
  return n;
};

export function toXml(value, rootName = 'root') {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>'];
  function el(name, v, ind) {
    const nm = xmlName(name);
    if (isArr(v)) { for (const it of v) el(name, it, ind); return; }
    if (isObj(v)) {
      const attrs = Object.keys(v).filter(k => k.startsWith('@')).map(k => ` ${xmlName(k.slice(1))}="${xmlEsc(cellText(v[k]))}"`).join('');
      const kids = Object.keys(v).filter(k => !k.startsWith('@') && k !== '#text');
      const txt = v['#text'] !== undefined ? xmlEsc(cellText(v['#text'])) : '';
      if (!kids.length) { out.push(`${ind}<${nm}${attrs}>${txt}</${nm}>`); return; }
      out.push(`${ind}<${nm}${attrs}>${txt}`);
      for (const k of kids) el(k, v[k], ind + '  ');
      out.push(`${ind}</${nm}>`);
      return;
    }
    if (v === null || v === undefined) { out.push(`${ind}<${nm}/>`); return; }
    out.push(`${ind}<${nm}>${xmlEsc(cellText(v))}</${nm}>`);
  }
  if (isObj(value) && Object.keys(value).length === 1 && !isArr(Object.values(value)[0])) {
    const k = Object.keys(value)[0];
    el(k, value[k], '');
  } else if (isArr(value)) {
    out.push(`<${xmlName(rootName)}>`);
    for (const it of value) el('item', it, '  ');
    out.push(`</${xmlName(rootName)}>`);
  } else el(rootName, value, '');
  return out.join('\n');
}

// ---------- YAML ----------

function toPlain(v) {
  if (v instanceof RawNum) {
    const n = Number(v.raw);
    return /^-?\d+$/.test(v.raw) && !Number.isSafeInteger(n) ? v.raw : n;
  }
  if (isArr(v)) return v.map(toPlain);
  if (isObj(v)) { const o = {}; for (const k of Object.keys(v)) o[k] = toPlain(v[k]); return o; }
  return v;
}

export function toYaml(value) {
  return yamlDump(toPlain(value), { noRefs: true, lineWidth: -1, sortKeys: false });
}

// ---------- JSONL ----------

export function parseJsonl(text) {
  return text.split(/\r?\n/).filter(l => l.trim()).map((l, i) => {
    try { return parse(l); } catch (e) { throw new Error('Riga ' + (i + 1) + ': ' + e.message); }
  });
}

export function toJsonl(value) {
  return (isArr(value) ? value : [value]).map(v => stringify(v, 0)).join('\n');
}

// ---------- Ingresso ----------

export const IMPORT_ACCEPT = '.json,.jsonc,.json5,.jsonl,.ndjson,.geojson,.csv,.tsv,.txt,.xlsx,.xml,.yaml,.yml,.md,.markdown,.sql';

// Restituisce { text } se il file e gia JSON, altrimenti { value } da serializzare.
export async function importFile(file, settings) {
  const name = file.name.toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  if (ext === 'xlsx') {
    const sheets = await readXlsx(await file.arrayBuffer());
    const names = Object.keys(sheets);
    const conv = rows => rowsToObjects(rows.map(r => Array.from(r, x => (x === undefined ? null : x))), false);
    if (names.length === 1) return { value: conv(sheets[names[0]]) };
    const o = {};
    for (const n of names) o[n] = conv(sheets[n]);
    return { value: o };
  }
  const text = await file.text();
  switch (ext) {
    case 'csv': return { value: parseCsv(text) };
    case 'tsv': return { value: parseCsv(text, '\t') };
    case 'json5': return { value: JSON5.parse(text) };
    case 'jsonl': case 'ndjson': return { value: parseJsonl(text) };
    case 'xml': return { value: parseXml(text) };
    case 'yaml': case 'yml': return { value: yamlLoad(text, { schema: CORE_SCHEMA }) };
    case 'md': case 'markdown': return { value: parseMarkdown(text) };
    case 'sql': return { value: parseSql(text) };
    default: return { text };
  }
}

// ---------- Uscita ----------

export const EXPORT_FORMATS = [
  { id: 'json', label: 'JSON', ext: 'json', mime: 'application/json' },
  { id: 'jsonmin', label: 'exportMinified', ext: 'json', mime: 'application/json' },
  { id: 'jsonl', label: 'JSONL', ext: 'jsonl', mime: 'application/x-ndjson' },
  { id: 'csv', label: 'CSV', ext: 'csv', mime: 'text/csv' },
  { id: 'xlsx', label: 'Excel (.xlsx)', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', binary: true },
  { id: 'md', label: 'Markdown', ext: 'md', mime: 'text/markdown' },
  { id: 'sql', label: 'SQL INSERT', ext: 'sql', mime: 'application/sql' },
  { id: 'xml', label: 'XML', ext: 'xml', mime: 'application/xml' },
  { id: 'yaml', label: 'YAML', ext: 'yaml', mime: 'application/yaml' },
];

export function exportValue(value, fmt, opts) {
  switch (fmt) {
    case 'json': return stringify(value, opts.indent);
    case 'jsonmin': return stringify(value, 0);
    case 'jsonl': return toJsonl(value);
    case 'csv': return toCsv(value, opts.delimiter || ',');
    case 'md': return toMarkdown(value);
    case 'sql': return toSql(value, opts.table || 'dati');
    case 'xml': return toXml(value, opts.root || 'root');
    case 'yaml': return toYaml(value);
    case 'xlsx': {
      const { cols, recs } = toRecords(value);
      const rows = [cols, ...recs.map(r => cols.map(c => {
        const v = r[c];
        if (v instanceof RawNum) { const n = Number(v.raw); return Number.isSafeInteger(n) || !/^-?\d+$/.test(v.raw) ? n : v.raw; }
        return isContainer(v) ? stringify(v, 0) : v;
      }))];
      return writeXlsx(rows);
    }
    default: throw new Error('Formato sconosciuto');
  }
}

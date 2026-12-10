// Phase 46: statische Pruefungen der Demo-Datei (ohne Browser).
// - Inline-Skripte extrahieren und ihre SHA-256-Hashes berechnen (Abgleich mit der Meta-CSP)
// - Inline-Ereignis-Handler (on*="...") im Markup und in Skript-Strings finden
// - HTML-erzeugende Template-Literale und String-Verkettungen finden, deren Interpolationen nicht maskiert sind
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const acorn = require('acorn');
const walk = require('acorn-walk');

const INDEX = path.resolve(__dirname, '..', 'index.html');

function readIndex() { return fs.readFileSync(INDEX, 'utf8'); }

// Klassische Inline-Skripte: <script> ohne src. Der Hash gilt fuer den Text zwischen den Tags (CSP Level 3).
function inlineScripts(src = readIndex()) {
  const out = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(src))) {
    const attrs = m[1] || '';
    if (/\ssrc\s*=/.test(attrs)) continue;
    const body = m[2];
    const offset = m.index + m[0].indexOf('>') + 1;
    out.push({ attrs, body, offset, hash: 'sha256-' + crypto.createHash('sha256').update(body, 'utf8').digest('base64') });
  }
  return out;
}

function metaCsp(src = readIndex()) {
  const m = src.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i);
  if (!m) return null;
  const policy = {};
  for (const part of m[1].split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) policy[name.toLowerCase()] = values;
  }
  return policy;
}

function lineOf(src, pos) { let n = 1; for (let i = 0; i < pos; i++) if (src.charCodeAt(i) === 10) n++; return n; }

// Inline-Handler: Attribute on<name>= in Markup oder in Strings, die als HTML eingefuegt werden.
// Gesucht wird im gesamten Dokument; Treffer in Kommentaren zaehlen mit, damit nichts durchrutscht.
function inlineHandlers(src = readIndex()) {
  const hits = [];
  // Attributnamen ohne Ruecksicht auf Gross-/Kleinschreibung, Wert mit oder ohne Anfuehrungszeichen
  const re = /<[a-zA-Z][^<>]*?\s(on[a-z]+)\s*=/gi;
  let m;
  while ((m = re.exec(src))) hits.push({ line: lineOf(src, m.index), attr: m[1].toLowerCase() });
  return hits;
}

// --- Maskierungspruefung --------------------------------------------------------------------------
// Escape-Funktionen: liefern HTML-sicheren Text fuer Element- und Attributinhalt in Anfuehrungszeichen.
// Escape-Funktionen werden nicht am Namen erkannt, sondern an der Bindung am Aufruf: der Name muss in seinem
// Gueltigkeitsbereich auf eine Funktion (oder einen Alias davon) aufloesen, die in einer VM nachweislich
// & < > " ' ersetzt (verifyEscaper). Eine gleichnamige Funktion in einem anderen Bereich zaehlt nicht.
// Funktionen, die nachweislich HTML aus maskierten Teilen bauen und deren Ergebnis eingefuegt werden darf
const SAFE_BUILDERS = new Set(['galleryOriginHtml']); // nur als Deklaration auf Programmebene
const NUMERIC_METHODS = new Set(['toFixed', 'toPrecision', 'round', 'floor', 'ceil', 'min', 'max', 'abs', 'log10', 'sqrt', 'pow', 'trunc']);
const NUMERIC_FUNCS = new Set(['Number', 'parseInt', 'parseFloat']);

// Probe: alle fuenf Zeichen muessen ersetzt sein, Entitaeten duerfen nur mit & beginnen
const ESC_PROBE = `<a title="x" data-y='z'>&amp;</a>`;
const ESC_EXPECTED = ['&#39;', '&#x27;', '&apos;'].map(q => `&lt;a title=&quot;x&quot; data-y=${q}z${q}&gt;&amp;amp;&lt;/a&gt;`);
const vm = require('vm');
const verified = new WeakMap();
const nodeCode = new WeakMap(); // Funktionsknoten -> Quelltext seines Skripts
function verifyEscaper(fnNode) {
  if (verified.has(fnNode)) return verified.get(fnNode);
  let ok = false;
  try {
    const src = nodeCode.get(fnNode).slice(fnNode.start, fnNode.end);
    const f = fnNode.type === 'FunctionDeclaration' ? vm.runInNewContext(`${src}; ${fnNode.id.name}`, {}, { timeout: 50 }) : vm.runInNewContext(`(${src})`, {}, { timeout: 50 });
    ok = typeof f === 'function' && ESC_EXPECTED.includes(String(f(ESC_PROBE))) && f(null) !== undefined;
  } catch { ok = false; }
  verified.set(fnNode, ok);
  return ok;
}
// Loest einen Bezeichner auf Funktionsknoten auf (Deklaration, Pfeilfunktion, Alias); null, wenn unklar
function resolveFunctions(name, scope, seen = new Set()) {
  if (seen.has(name)) return null; seen.add(name);
  const defs = scope.resolve ? scope.resolve(name) : [];
  if (!defs.length) return null;
  const out = [];
  for (const d of defs) {
    if (/Function/.test(d.type)) out.push(d);
    else if (d.type === 'Identifier') { const r = resolveFunctions(d.name, scope, seen); if (!r) return null; out.push(...r); }
    else return null;
  }
  return out;
}
function isEscaperCall(node, scope) {
  if (node.callee.type !== 'Identifier') return false;
  const fns = resolveFunctions(node.callee.name, scope);
  return !!fns && fns.length > 0 && fns.every(f => verifyEscaper(f));
}

// HTML-Tags sind in dieser Datei klein geschrieben; XML (ERN, Rekordbox) nutzt Grossbuchstaben und landet nicht im DOM
const TAG_RE = /<\/?[a-z][a-z0-9-]*[\s>/]/;

function isHtmlTemplate(node) {
  return node.type === 'TemplateLiteral' && node.quasis.some(q => TAG_RE.test(q.value.cooked ?? q.value.raw) || /<[a-z][a-z0-9-]*$/.test(q.value.cooked ?? ''));
}

function calleeName(node) {
  if (node.type !== 'CallExpression') return null;
  const c = node.callee;
  if (c.type === 'Identifier') return c.name;
  if (c.type === 'MemberExpression' && !c.computed) return c.property.name;
  return null;
}

// Liefert true, wenn ein Ausdruck sicher als HTML-Teil eingesetzt werden kann.
// scope.resolve(name) liefert die Zuweisungen an einen Namen in der naechsten umschliessenden Funktion.
function isSafe(node, scope, depth = 0) {
  if (depth > 12) return false;
  const rec = (x, sc = scope) => isSafe(x, sc, depth + 1);
  switch (node.type) {
    case 'Literal': return true; // Literale stehen im Quelltext und sind bewusst gesetzt
    case 'TemplateLiteral': return node.expressions.every(e => rec(e));
    case 'ChainExpression': return rec(node.expression);
    case 'ConditionalExpression': return rec(node.consequent) && rec(node.alternate);
    case 'LogicalExpression': return (node.operator === '&&' ? true : rec(node.left)) && rec(node.right);
    case 'UnaryExpression': case 'UpdateExpression': return true;
    case 'BinaryExpression':
      if (node.operator === '+') return rec(node.left) && rec(node.right);
      return true; // - * / % ** und Vergleiche ergeben Zahl oder Boolean
    case 'MemberExpression':
      return !node.computed && node.property.name === 'length';
    case 'CallExpression': {
      const name = calleeName(node);
      if (isEscaperCall(node, scope)) return true;
      if (SAFE_BUILDERS.has(name) && node.callee.type === 'Identifier' && (resolveFunctions(name, { ...scope, resolve: scope.resolveTop }) || []).some(f => f.type === 'FunctionDeclaration')) return true;
      if (NUMERIC_METHODS.has(name) || NUMERIC_FUNCS.has(name)) return true;
      if (name === 'toLocaleTimeString' || name === 'toLocaleString' || name === 'toLocaleDateString') return true;
      if (node.callee.type === 'MemberExpression') {
        const obj = node.callee.object;
        if (name === 'join') return (!node.arguments[0] || rec(node.arguments[0])) && rec(obj);
        if (name === 'slice' || name === 'filter' || name === 'repeat' || name === 'concat') return rec(obj) && node.arguments.every(a => name !== 'concat' || rec(a));
        if (name === 'map' || name === 'flatMap') {
          const fn = node.arguments[0];
          if (!fn || !/FunctionExpression$/.test(fn.type)) return false;
          const inner = { ...scope, extraSafe: new Set([...(scope.extraSafe || []), ...(fn.params[1] && fn.params[1].type === 'Identifier' ? [fn.params[1].name] : [])]) };
          if (fn.body.type !== 'BlockStatement') return rec(fn.body, inner);
          let ok = true;
          walk.simple(fn.body, { ReturnStatement(r) { if (r.argument && !isSafe(r.argument, { ...inner, fn }, depth + 1)) ok = false; } });
          return ok;
        }
      }
      if (node.callee.type === 'Identifier') {
        const defs = scope.resolve ? scope.resolve(node.callee.name, scope) : [];
        // lokale Hilfsfunktion (const f = (..) => `...`): sicher, wenn ihr Rueckgabewert sicher ist
        return defs.length > 0 && defs.every(d => /FunctionExpression$/.test(d.type) && d.body.type !== 'BlockStatement' && rec(d.body, { ...scope, extraSafe: new Set([...(scope.extraSafe || []), ...d.params.filter(p => p.type === 'Identifier').map(p => p.name)].filter(n => false)) }));
      }
      return false;
    }
    case 'Identifier': {
      if (scope.extraSafe && scope.extraSafe.has(node.name)) return true;
      if (!scope.resolve) return false;
      const key = node.name;
      scope.visiting = scope.visiting || new Set();
      if (scope.visiting.has(key)) return true; // Zyklus (html += ...): die anderen Zuweisungen entscheiden
      scope.visiting.add(key);
      const defs = scope.resolve(key, scope);
      const ok = defs.length > 0 && defs.every(d => rec(d));
      scope.visiting.delete(key);
      return ok;
    }
    case 'ArrayExpression': return node.elements.every(e => !e || (e.type === 'SpreadElement' ? rec(e.argument) : rec(e)));
    default: return false;
  }
}

function parseScripts(src = readIndex()) {
  return inlineScripts(src).map(s => ({ ...s, ast: acorn.parse(s.body, { ecmaVersion: 'latest', sourceType: 'script' }) }));
}

// Zuweisungen je Funktion: Map(funktionsknoten -> Map(name -> [werte])). Programmebene = ast.
function buildAssignments(ast) {
  const byFn = new Map();
  const get = fn => { if (!byFn.has(fn)) byFn.set(fn, new Map()); return byFn.get(fn); };
  walk.fullAncestor(ast, (n, _st, anc) => {
    const fn = [...anc].reverse().find(a => a !== n && /Function/.test(a.type)) || ast;
    const add = (name, v) => { const m = get(fn); if (!m.has(name)) m.set(name, []); m.get(name).push(v); };
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') {
      const loop = anc.find(a => a.type === 'ForOfStatement' || a.type === 'ForInStatement');
      if (n.init) add(n.id.name, n.init);
      else if (loop && loop.left.declarations && loop.left.declarations.includes(n)) add(n.id.name, { type: 'Unknown' });
      else add(n.id.name, { type: 'Literal', value: null });
    }
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') add(n.left.name, n.right);
    if (n.type === 'FunctionDeclaration' && n.id) add(n.id.name, n);
    if (/Function/.test(n.type)) {
      // Indexparameter von map/forEach/filter ist eine Zahl
      const parent = anc[anc.length - 2];
      const isIterCb = parent && parent.type === 'CallExpression' && parent.arguments[0] === n && /^(map|forEach|flatMap|filter)$/.test(calleeName(parent) || '');
      n.params.forEach((p, k) => { if (p.type !== 'Identifier') return; const m = get(n); if (!m.has(p.name)) m.set(p.name, []); m.get(p.name).push(isIterCb && k === 1 ? { type: 'Literal', value: 0 } : { type: 'Unknown' }); });
    }
  });
  return byFn;
}

function unsafeInterpolations(src = readIndex()) {
  const findings = [];
  const parsed = parseScripts(src).map(s => ({ ...s, byFn: buildAssignments(s.ast) }));
  // Programmebene aller Inline-Skripte zusammen: klassische Skripte teilen sich den globalen Bereich
  const top = new Map();
  for (const s of parsed) {
    walk.full(s.ast, n => { if (/Function/.test(n.type)) nodeCode.set(n, s.body); });
    const m = s.byFn.get(s.ast);
    if (m) for (const [k, v] of m) top.set(k, (top.get(k) || []).concat(v));
  }
  for (const s of parsed) {
    const byFn = s.byFn;
    const report = (node, kind) => findings.push({ line: lineOf(src, s.offset + node.start), kind, expr: s.body.slice(node.start, node.end).replace(/\s+/g, ' ').slice(0, 160) });
    walk.fullAncestor(s.ast, (n, _st, anc) => {
      const fns = [...anc].reverse().filter(a => a !== n && /Function/.test(a.type)).concat([s.ast]);
      const scope = {
        resolve(name) { for (const f of fns) { if (f === s.ast) break; const m = byFn.get(f); if (m && m.has(name)) return m.get(name); } return top.get(name) || []; },
        resolveTop(name) { return top.get(name) || []; }
      };
      if (isHtmlTemplate(n)) for (const e of n.expressions) if (!isSafe(e, scope)) report(e, 'template');
      if (n.type === 'BinaryExpression' && n.operator === '+' && !(anc[anc.length - 2] && anc[anc.length - 2].type === 'BinaryExpression' && anc[anc.length - 2].operator === '+')) {
        const parts = [];
        (function flat(x) { if (x.type === 'BinaryExpression' && x.operator === '+') { flat(x.left); flat(x.right); } else parts.push(x); })(n);
        const html = parts.some(p => (p.type === 'Literal' && typeof p.value === 'string' && TAG_RE.test(p.value)) || isHtmlTemplate(p));
        if (html) for (const p of parts) if (p.type !== 'Literal' && !isHtmlTemplate(p) && !isSafe(p, scope)) report(p, 'concat');
      }
      const isSink = l => l.type === 'MemberExpression' && !l.computed && /^(innerHTML|outerHTML)$/.test(l.property.name);
      if (n.type === 'AssignmentExpression' && isSink(n.left) && !isHtmlTemplate(n.right) && !isSafe(n.right, scope)) report(n.right, 'sink');
      if (n.type === 'CallExpression' && calleeName(n) === 'insertAdjacentHTML') {
        const a = n.arguments[1];
        if (a && !isHtmlTemplate(a) && !isSafe(a, scope)) report(a, 'sink');
      }
    });
  }
  const seen = new Set();
  return findings.filter(f => { const k = f.line + f.expr; if (seen.has(k)) return false; seen.add(k); return true; });
}

module.exports = { INDEX, readIndex, inlineScripts, metaCsp, inlineHandlers, unsafeInterpolations, parseScripts, lineOf };

if (require.main === module) {
  const src = readIndex();
  const cmd = process.argv[2] || 'all';
  if (cmd === 'csp-update') {
    // Traegt die aktuellen Hashes der Inline-Skripte in script-src der Meta-CSP ein (ersetzt vorhandene sha256-Quellen)
    const hashes = inlineScripts(src).map(s => `'${s.hash}'`).join(' ');
    const next = src.replace(/(<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*?script-src 'self' blob:)((?: '(?:sha256-[^']+)'| __SCRIPT_HASHES__)+)/, `$1 ${hashes}`);
    if (next === src && !src.includes(hashes)) { console.error('script-src in der Meta-CSP nicht gefunden'); process.exit(1); }
    fs.writeFileSync(INDEX, next);
    console.log('script-src aktualisiert:', hashes);
  }
  if (cmd === 'hashes' || cmd === 'all') for (const s of inlineScripts(src)) console.log('script', lineOf(src, s.offset), s.hash);
  if (cmd === 'handlers' || cmd === 'all') { const h = inlineHandlers(src); console.log('handlers', h.length); for (const x of h.slice(0, 20)) console.log('  ', x.line, x.attr); }
  if (cmd === 'escape' || cmd === 'all') { const f = unsafeInterpolations(src); console.log('unsafe', f.length); for (const x of f) console.log('  ', x.line, x.kind, x.expr); }
}

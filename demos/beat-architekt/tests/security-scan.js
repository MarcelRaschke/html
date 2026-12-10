// Phase 46: statische Pruefung der HTML-Vorlagen in index.html (acorn-AST, keine Regex auf JS).
// Jede ${}-Interpolation in einem Template-Literal, das HTML-Tags enthaelt, muss eine sichere Form haben:
//   - escapeHtml(...), attrJson(...) oder einer der bestehenden lokalen Escaper (esc, collabEsc, escA, escapeXml, xmlEsc)
//   - Zahlformatierung oder Arithmetik (toFixed, Math.*, Number(), parseInt, .length, -, *, /, %)
//   - Literale, Ternaere und logische Ausdruecke mit sicheren Zweigen, '+' aus sicheren Teilen
//   - verschachtelte Vorlagen und .map(x => `...`).join(sep): deren Interpolationen und der Trenner werden
//     rekursiv im HTML-Kontext geprueft, auch ohne eigene Tags
//   - Schleifenindizes (i, idx, s, n) und eine kurze Liste bereits aus Vorlagen gebauter HTML-Fragmente
// Alles andere ist ein Befund. Neue Ausnahmen gehoeren begruendet in die Listen unten, nicht in den Aufrufer.
// Escaper werden nicht am Namen allein erkannt (Review #328): der Name muss am Aufruf ueber seinen
// Gueltigkeitsbereich (Block, Funktion, dann die gemeinsame Programmebene beider Skripte) auf eine Funktion
// oder einen Alias davon aufloesen, die in einer VM nachweislich & < > " ' ersetzt. Eine gleichnamige Funktion
// in einem anderen Bereich oder ein gleichnamiger Parameter zaehlt nicht.
const acorn = require('acorn');
const vm = require('vm');

const ESCAPERS = new Set(['escapeHtml', 'attrJson', 'esc', 'collabEsc', 'escA', 'escapeXml', 'xmlEsc']);
const HTML_TAG = /<\/?(div|span|button|input|option|select|a|b|small|strong|td|tr|th|table|thead|tbody|li|ul|ol|p|h[1-6]|img|label|canvas|svg|i|em|br|hr|code|pre|details|summary|section|figure|figcaption|textarea)[\s>/]/;
// Zaehler in for-Schleifen
const INDEX_NAMES = new Set(['i', 'idx', 's', 'n']);
// Variablen, die selbst aus geprueften Vorlagen bestehen (Quelltext exakt)
const HTML_FRAGMENTS = new Set(['fields', 'head', 'body', 'sel', 'galleryOriginHtml(it)', 'opt(p.mapping[f.key])']);

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const k in node) {
    const v = node[k];
    if (Array.isArray(v)) v.forEach(x => walk(x, visit, node));
    else if (v && typeof v.type === 'string') walk(v, visit, node);
  }
}

// --- Bindung und Pruefung der Escaper ---------------------------------------------------------------
const isFn = n => n && /^(FunctionExpression|ArrowFunctionExpression)$/.test(n.type);

// Deklaration von name direkt in diesem Bereich: FunctionDeclaration, VariableDeclarator oder Parameter
function declaredIn(scope, name) {
  if (/Function/.test(scope.type)) {
    for (const p of scope.params) if (p.type === 'Identifier' && p.name === name) return { kind: 'param', node: p };
    if (scope.id && scope.id.name === name && scope.type === 'FunctionExpression') return { kind: 'fn', node: scope };
    return null;
  }
  const body = scope.type === 'Program' || scope.type === 'BlockStatement' ? scope.body : null;
  if (!body) return null;
  for (const st of body) {
    if (st.type === 'FunctionDeclaration' && st.id.name === name) return { kind: 'fn', node: st };
    if (st.type === 'VariableDeclaration') for (const d of st.declarations) if (d.id.type === 'Identifier' && d.id.name === name) return { kind: 'var', node: d };
  }
  return null;
}

// Programm: { ast, src, parents }. Sucht die Bindung von name ab node aufwaerts, zuletzt in allen Programmen.
function resolveBinding(prog, node, name, programs) {
  for (let n = prog.parents.get(node); n; n = prog.parents.get(n)) {
    if (n.type === 'Program') break;
    const d = declaredIn(n, name);
    if (d) return { ...d, prog };
  }
  for (const p of [prog, ...programs.filter(x => x !== prog)]) {
    const d = declaredIn(p.ast, name);
    if (d) return { ...d, prog: p };
  }
  return null;
}

const ESC_PROBE = `<a title="x" data-y='z'>&amp;</a>`;
// Ergebnis ist HTML-sicher: keines der fuenf Zeichen roh, & nur als Beginn einer Entitaet, Probe noch erkennbar
function escapesProbe(out) {
  return typeof out === 'string' && !/[<>"']/.test(out) && !/&(?!(#\d+|#x[0-9a-f]+|[a-z]+);)/i.test(out) && /title=/.test(out);
}

// Quelltext der Escaper auf Programmebene beider Skripte: Kontext fuer Escaper, die andere aufrufen (attrJson)
function programEscaperPrelude(programs) {
  const parts = [];
  for (const p of programs) for (const st of p.ast.body) {
    if (st.type === 'FunctionDeclaration' && ESCAPERS.has(st.id.name)) parts.push(p.src.slice(st.start, st.end));
    if (st.type === 'VariableDeclaration') for (const d of st.declarations)
      if (d.id.type === 'Identifier' && ESCAPERS.has(d.id.name) && isFn(d.init)) parts.push(`var ${d.id.name} = ${p.src.slice(d.init.start, d.init.end)};`);
  }
  return parts.join('\n');
}

function makeEscaperCheck(programs) {
  const prelude = programEscaperPrelude(programs);
  const cache = new Map();
  function verify(b, depth = 0) {
    if (!b || b.kind === 'param' || depth > 4) return false;
    if (cache.has(b.node)) return cache.get(b.node);
    let ok = false;
    const src = b.prog.src;
    if (b.kind === 'var' && b.node.init && b.node.init.type === 'Identifier') {
      // Alias: const e = escapeHtml
      ok = ESCAPERS.has(b.node.init.name) && verify(resolveBinding(b.prog, b.node, b.node.init.name, programs), depth + 1);
    } else {
      const fnSrc = b.kind === 'fn' ? src.slice(b.node.start, b.node.end) : isFn(b.node.init) ? src.slice(b.node.init.start, b.node.init.end) : null;
      if (fnSrc) {
        try {
          const out = vm.runInNewContext(`${prelude}\n;(${b.node.type === 'FunctionDeclaration' ? `function(){ ${fnSrc}; return ${b.node.id.name}; }()` : fnSrc})(probe)`, { probe: ESC_PROBE }, { timeout: 200 });
          ok = escapesProbe(out);
        } catch { ok = false; }
      }
    }
    cache.set(b.node, ok);
    return ok;
  }
  return (prog, call, name) => verify(resolveBinding(prog, call, name, programs));
}

function mapJoinParts(e) {
  // x.map(cb => `...`).join(sep): liefert Callback-Vorlage und Trenner, sonst null
  const c = e.callee;
  if (!(c.type === 'MemberExpression' && !c.computed && c.property.name === 'join' && c.object.type === 'CallExpression')) return null;
  const inner = c.object.callee;
  if (!(inner.type === 'MemberExpression' && !inner.computed && inner.property.name === 'map')) return null;
  const cb = c.object.arguments[0];
  if (!cb || !/Function/.test(cb.type) || cb.body.type !== 'TemplateLiteral') return null;
  return { body: cb.body, sep: e.arguments };
}

// Liefert die Teilausdruecke, deren Wert unmaskiert in der HTML-Ausgabe landen kann.
// Verschachtelte Vorlagen, Ternaere, logische Ausdruecke, '+' und map/join werden rekursiv
// im HTML-Kontext der aeusseren Vorlage geprueft, auch wenn sie selbst keine Tags enthalten.
function makeChecker(prog, isEscaper) {
  const src = prog.src;
  function unsafe(e) {
    if (e.type === 'Identifier' && INDEX_NAMES.has(e.name)) return [];
    if (HTML_FRAGMENTS.has(src.slice(e.start, e.end))) return [];
    switch (e.type) {
      case 'Literal': return typeof e.value === 'number' || typeof e.value === 'string' ? [] : [e];
      case 'TemplateLiteral': return e.expressions.flatMap(unsafe);
      case 'ChainExpression': return unsafe(e.expression);
      case 'UpdateExpression': return [];
      case 'UnaryExpression': return e.operator === '-' || e.operator === '+' ? [] : [e];
      case 'ConditionalExpression': return [...unsafe(e.consequent), ...unsafe(e.alternate)];
      case 'LogicalExpression': return [...unsafe(e.left), ...unsafe(e.right)];
      case 'MemberExpression': return !e.computed && (e.property.name === 'length' || e.property.name === 'size') ? [] : [e];
      case 'BinaryExpression':
        if (['-', '*', '/', '%'].includes(e.operator)) return [];
        return e.operator === '+' ? [...unsafe(e.left), ...unsafe(e.right)] : [e];
      case 'CallExpression': {
        const c = e.callee;
        const mj = mapJoinParts(e);
        if (mj) return [...unsafe(mj.body), ...mj.sep.flatMap(unsafe)];
        if (c.type === 'Identifier') {
          if (['Number', 'parseInt', 'parseFloat'].includes(c.name)) return [];
          return ESCAPERS.has(c.name) && isEscaper(prog, e, c.name) ? [] : [e];
        }
        if (c.type === 'MemberExpression' && !c.computed && ['toFixed', 'toPrecision'].includes(c.property.name)) return [];
        return c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'Math' ? [] : [e];
      }
      default: return [e];
    }
  }
  return unsafe;
}

// Skripte parsen und Elternverweise fuer die Bereichsaufloesung merken
function parsePrograms(scripts) {
  return scripts.map(({ src, base = 0 }) => {
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script' });
    const parents = new Map();
    walk(ast, (n, parent) => { if (parent) parents.set(n, parent); });
    return { ast, src, base, parents };
  });
}

// Liefert [{ script, pos, expr }] fuer jede unsichere Interpolation; scripts: [{ src, base }] teilen sich eine Programmebene
function unsafeInScripts(scripts) {
  const programs = parsePrograms(scripts);
  const isEscaper = makeEscaperCheck(programs);
  const found = [];
  programs.forEach((prog, idx) => {
    const { ast, src } = prog;
    const unsafe = makeChecker(prog, isEscaper);
    const seen = new Set();
    walk(ast, n => {
      if (n.type !== 'TemplateLiteral') return;
      if (!HTML_TAG.test(n.quasis.map(q => q.value.raw).join(''))) return;
      for (const e of n.expressions.flatMap(unsafe)) {
        if (seen.has(e.start)) continue; // verschachtelte HTML-Vorlagen werden zweimal besucht
        seen.add(e.start);
        found.push({ script: idx, pos: prog.base + e.start, expr: src.slice(e.start, e.end).replace(/\s+/g, ' ').slice(0, 160) });
      }
    });
  });
  return found;
}

// Liefert [{ line, expr }] fuer jede unsichere Interpolation in den Inline-Skripten von index.html
function unsafeInterpolations(html) {
  const scripts = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) scripts.push({ src: m[1], base: m.index + '<script>'.length });
  return unsafeInScripts(scripts).map(f => ({ line: html.slice(0, f.pos).split('\n').length, expr: f.expr }));
}

// Inline-Handler in Markup und HTML-Strings: Attributname ohne Ruecksicht auf Gross-/Kleinschreibung,
// Wert mit oder ohne Anfuehrungszeichen (Review #328)
function inlineHandlers(html) {
  const hits = [];
  const re = /<[a-zA-Z][^<>]*?\s(on[a-z]+)\s*=/gi;
  let m;
  while ((m = re.exec(html))) hits.push({ line: html.slice(0, m.index).split('\n').length, attr: m[1].toLowerCase() });
  return hits;
}

module.exports = { unsafeInterpolations, unsafeInScripts, inlineHandlers };

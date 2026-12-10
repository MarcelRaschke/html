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

// Alle Namen, die ein Muster bindet: Bezeichner, Vorgaben (a = ...), Destrukturierung, Rest (Review #330)
function patternNames(p, out = []) {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier': out.push(p.name); break;
    case 'AssignmentPattern': patternNames(p.left, out); break;
    case 'RestElement': patternNames(p.argument, out); break;
    case 'ArrayPattern': p.elements.forEach(e => patternNames(e, out)); break;
    case 'ObjectPattern': p.properties.forEach(pr => patternNames(pr.type === 'RestElement' ? pr : pr.value, out)); break;
  }
  return out;
}

// Deklaration von name direkt in diesem Bereich. kind 'param' heisst: gebunden, aber nicht pruefbar
// (Parameter, destrukturierte Variable, catch-Parameter); ein solcher Name zaehlt nie als Escaper.
function declaredIn(scope, name) {
  if (/Function/.test(scope.type)) {
    for (const p of scope.params) if (patternNames(p).includes(name)) return { kind: 'param', node: p };
    if (scope.id && scope.id.name === name && scope.type === 'FunctionExpression') return { kind: 'fn', node: scope };
    return null;
  }
  if (scope.type === 'CatchClause') return scope.param && patternNames(scope.param).includes(name) ? { kind: 'param', node: scope.param } : null;
  const decls = d => {
    for (const v of d.declarations) {
      if (v.id.type === 'Identifier' && v.id.name === name) return { kind: 'var', node: v };
      if (v.id.type !== 'Identifier' && patternNames(v.id).includes(name)) return { kind: 'param', node: v };
    }
    return null;
  };
  if (/^For(In|Of)?Statement$/.test(scope.type)) {
    const d = scope.type === 'ForStatement' ? scope.init : scope.left;
    return d && d.type === 'VariableDeclaration' ? decls(d) : null;
  }
  const body = scope.type === 'Program' || scope.type === 'BlockStatement' ? scope.body
    : scope.type === 'SwitchCase' ? scope.consequent : null;
  if (!body) return null;
  for (const st of body) {
    if (st.type === 'FunctionDeclaration' && st.id.name === name) return { kind: 'fn', node: st };
    if (st.type === 'ClassDeclaration' && st.id.name === name) return { kind: 'param', node: st };
    if (st.type === 'VariableDeclaration') { const d = decls(st); if (d) return d; }
  }
  return null;
}

// Programm: { ast, src, parents }. Sucht die Bindung von name ab node aufwaerts, zuletzt in allen Programmen.
function resolveBinding(prog, node, name, programs) {
  for (let n = prog.parents.get(node); n; n = prog.parents.get(n)) {
    if (n.type === 'Program') break;
    const d = declaredIn(n, name);
    if (d) return { ...d, prog, scope: n };
  }
  for (const p of [prog, ...programs.filter(x => x !== prog)]) {
    const d = declaredIn(p.ast, name);
    if (d) return { ...d, prog: p, scope: p.ast };
  }
  return null;
}

// Die Probe enthaelt ein nacktes & und eine Entitaet: ein Escaper ohne &-Ersetzung faellt auf (Review #330)
const ESC_PROBE = `<a title="x" data-y='z'>R & B &amp;</a>`;
// Ergebnis ist HTML-sicher: keines der fuenf Zeichen roh, & nur als Beginn einer Entitaet, die vorhandene
// Entitaet selbst maskiert (&amp;amp;), Probe noch erkennbar
function escapesProbe(out) {
  return typeof out === 'string' && !/[<>"']/.test(out) && !/&(?!(#\d+|#x[0-9a-f]+|[a-z]+);)/i.test(out)
    && /&amp;amp;/.test(out) && /title=/.test(out);
}

// Freie Bezeichner eines Helfers muessen auf die Programmebene aufloesen: nur dort liefert das Vorspiel der VM
// dieselbe Funktion. Ein Bezug auf einen Parameter oder eine lokale Variable eines umgebenden Bereichs
// (render(escapeHtml, x) { const esc = v => escapeHtml(v) }) ist nicht pruefbar und wird abgelehnt (Review #330).
function capturesOnlyProgramLevel(prog, fn, programs) {
  let ok = true;
  walk(fn, (n, parent) => {
    if (!ok || n.type !== 'Identifier') return;
    if (parent && parent.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
    if (parent && parent.type === 'Property' && parent.key === n && !parent.computed && !parent.shorthand) return;
    const b = resolveBinding(prog, n, n.name, programs);
    if (!b || b.scope.type === 'Program') return;
    const inside = b.prog === prog && b.node.start >= fn.start && b.node.end <= fn.end;
    if (!inside) ok = false;
  });
  return ok;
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
      const fnNode = b.kind === 'fn' ? b.node : isFn(b.node.init) ? b.node.init : null;
      const fnSrc = fnNode ? src.slice(fnNode.start, fnNode.end) : null;
      if (fnSrc && capturesOnlyProgramLevel(b.prog, fnNode, programs)) {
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
// Tags werden zeichenweise gelesen: ein < oder > in einem Attributwert in Anfuehrungszeichen beendet das Tag nicht
// und verdeckt so keinen Handler dahinter (Codex-Review #330). Ein < ausserhalb von Anfuehrungszeichen beendet ein
// Bruchstueck aus einer Vorlage, das kein vollstaendiges Tag bildet.
function inlineHandlers(html) {
  const hits = [];
  const ws = c => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
  const nameChar = c => !(ws(c) || c === '"' || c === "'" || c === '<' || c === '>' || c === '/' || c === '=');
  for (let i = html.indexOf('<'); i !== -1; i = html.indexOf('<', i + 1)) {
    const c0 = html.charCodeAt(i + 1);
    if (!((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122))) continue;
    let j = i + 1, quote = null;
    while (j < html.length && !ws(html[j]) && html[j] !== '>' && html[j] !== '<') j++; // Tagname
    for (const end = Math.min(html.length, i + 3000); j < end; j++) {
      const c = html[j];
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '>' || c === '<') break;
      if (!ws(html[j - 1]) || ws(c)) continue;
      // Beginn eines Attributnamens
      let k = j;
      while (k < end && nameChar(html[k])) k++;
      if (k === j) continue; // kein Namenszeichen (etwa / oder =)
      const name = html.slice(j, k);
      let e = k;
      while (e < end && ws(html[e])) e++;
      if (name.length > 2 && /^on[a-z]+$/i.test(name) && html[e] === '=') hits.push({ line: html.slice(0, j).split('\n').length, attr: name.toLowerCase() });
      j = k - 1;
    }
  }
  // zusaetzlich die einfache Suche bis zum naechsten < oder >: faengt Bruchstuecke mit unpaarigen Anfuehrungszeichen
  const seen = new Set(hits.map(h => h.line + ':' + h.attr));
  const loose = /<[a-zA-Z][^<>]*?\s(on[a-z]+)\s*=/gi;
  let m;
  while ((m = loose.exec(html))) {
    const h = { line: html.slice(0, m.index + m[0].length).split('\n').length, attr: m[1].toLowerCase() };
    if (!seen.has(h.line + ':' + h.attr)) { seen.add(h.line + ':' + h.attr); hits.push(h); }
  }
  return hits.sort((a, b) => a.line - b.line);
}

module.exports = { unsafeInterpolations, unsafeInScripts, inlineHandlers };

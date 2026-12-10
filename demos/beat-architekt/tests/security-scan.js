// Phase 46: statische Pruefung der HTML-Vorlagen in index.html (acorn-AST, keine Regex auf JS).
// Jede ${}-Interpolation in einem Template-Literal, das HTML-Tags enthaelt, muss eine sichere Form haben:
//   - escapeHtml(...), attrJson(...) oder einer der bestehenden lokalen Escaper (esc, collabEsc, escA, escapeXml, xmlEsc)
//   - Zahlformatierung oder Arithmetik (toFixed, Math.*, Number(), parseInt, .length, -, *, /, %)
//   - Literale, Ternaere und logische Ausdruecke mit sicheren Zweigen, '+' aus sicheren Teilen
//   - verschachtelte Vorlagen und .map(x => `...`).join(sep): deren Interpolationen und der Trenner werden
//     rekursiv im HTML-Kontext geprueft, auch ohne eigene Tags
//   - Schleifenindizes (i, idx, s, n) und eine kurze Liste bereits aus Vorlagen gebauter HTML-Fragmente
// Alles andere ist ein Befund. Neue Ausnahmen gehoeren begruendet in die Listen unten, nicht in den Aufrufer.
const acorn = require('acorn');

const ESCAPERS = new Set(['escapeHtml', 'attrJson', 'esc', 'collabEsc', 'escA', 'escapeXml', 'xmlEsc']);
const HTML_TAG = /<\/?(div|span|button|input|option|select|a|b|small|strong|td|tr|th|table|thead|tbody|li|ul|ol|p|h[1-6]|img|label|canvas|svg|i|em|br|hr|code|pre|details|summary|section|figure|figcaption|textarea)[\s>/]/;
// Zaehler in for-Schleifen
const INDEX_NAMES = new Set(['i', 'idx', 's', 'n']);
// Variablen, die selbst aus geprueften Vorlagen bestehen (Quelltext exakt)
const HTML_FRAGMENTS = new Set(['fields', 'head', 'body', 'sel', 'galleryOriginHtml(it)', 'opt(p.mapping[f.key])']);

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const k in node) {
    const v = node[k];
    if (Array.isArray(v)) v.forEach(x => walk(x, visit));
    else if (v && typeof v.type === 'string') walk(v, visit);
  }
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
function makeChecker(src) {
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
        if (c.type === 'Identifier') return ESCAPERS.has(c.name) || ['Number', 'parseInt', 'parseFloat'].includes(c.name) ? [] : [e];
        if (c.type === 'MemberExpression' && !c.computed && ['toFixed', 'toPrecision'].includes(c.property.name)) return [];
        return c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'Math' ? [] : [e];
      }
      default: return [e];
    }
  }
  return unsafe;
}

// Liefert [{ line, expr }] fuer jede unsichere Interpolation in den Inline-Skripten
function unsafeInterpolations(html) {
  const found = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const src = m[1], base = m.index + '<script>'.length;
    const unsafe = makeChecker(src);
    const seen = new Set();
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script' });
    walk(ast, n => {
      if (n.type !== 'TemplateLiteral') return;
      if (!HTML_TAG.test(n.quasis.map(q => q.value.raw).join(''))) return;
      for (const e of n.expressions.flatMap(unsafe)) {
        if (seen.has(e.start)) continue; // verschachtelte HTML-Vorlagen werden zweimal besucht
        seen.add(e.start);
        found.push({ line: html.slice(0, base + e.start).split('\n').length, expr: src.slice(e.start, e.end).replace(/\s+/g, ' ').slice(0, 160) });
      }
    });
  }
  return found;
}

module.exports = { unsafeInterpolations };

// Phase 46: statische Pruefung der HTML-Vorlagen in index.html (acorn-AST, keine Regex auf JS).
// Jede ${}-Interpolation in einem Template-Literal, das HTML-Tags enthaelt, muss eine sichere Form haben:
//   - escapeHtml(...), attrJson(...) oder einer der bestehenden lokalen Escaper (esc, collabEsc, escA, escapeXml, xmlEsc)
//   - Zahlformatierung oder Arithmetik (toFixed, Math.*, Number(), parseInt, .length, -, *, /, %)
//   - Literale, Ternaere und logische Ausdruecke mit sicheren Zweigen, '+' aus sicheren Teilen
//   - verschachtelte Vorlagen (werden selbst geprueft) und .map(x => `...`).join()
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

function isMapJoin(e) {
  const c = e.callee;
  if (!(c.type === 'MemberExpression' && !c.computed && c.property.name === 'join' && c.object.type === 'CallExpression')) return false;
  const inner = c.object.callee;
  if (!(inner.type === 'MemberExpression' && !inner.computed && inner.property.name === 'map')) return false;
  const cb = c.object.arguments[0];
  return !!cb && /Function/.test(cb.type) && cb.body.type === 'TemplateLiteral';
}

function makeChecker(src) {
  function safe(e) {
    if (e.type === 'Identifier' && INDEX_NAMES.has(e.name)) return true;
    if (HTML_FRAGMENTS.has(src.slice(e.start, e.end))) return true;
    switch (e.type) {
      case 'Literal': return typeof e.value === 'number' || typeof e.value === 'string';
      case 'TemplateLiteral': return true;
      case 'ChainExpression': return safe(e.expression);
      case 'UpdateExpression': return true;
      case 'UnaryExpression': return e.operator === '-' || e.operator === '+';
      case 'ConditionalExpression': return safe(e.consequent) && safe(e.alternate);
      case 'LogicalExpression': return safe(e.left) && safe(e.right);
      case 'MemberExpression': return !e.computed && (e.property.name === 'length' || e.property.name === 'size');
      case 'BinaryExpression':
        if (['-', '*', '/', '%'].includes(e.operator)) return true;
        return e.operator === '+' && safe(e.left) && safe(e.right);
      case 'CallExpression': {
        const c = e.callee;
        if (isMapJoin(e)) return true;
        if (c.type === 'Identifier') return ESCAPERS.has(c.name) || ['Number', 'parseInt', 'parseFloat'].includes(c.name);
        if (c.type === 'MemberExpression' && !c.computed && ['toFixed', 'toPrecision'].includes(c.property.name)) return true;
        return c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'Math';
      }
      default: return false;
    }
  }
  return safe;
}

// Liefert [{ line, expr }] fuer jede unsichere Interpolation in den Inline-Skripten
function unsafeInterpolations(html) {
  const found = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const src = m[1], base = m.index + '<script>'.length;
    const safe = makeChecker(src);
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script' });
    walk(ast, n => {
      if (n.type !== 'TemplateLiteral') return;
      if (!HTML_TAG.test(n.quasis.map(q => q.value.raw).join(''))) return;
      for (const e of n.expressions) {
        if (safe(e)) continue;
        found.push({ line: html.slice(0, base + e.start).split('\n').length, expr: src.slice(e.start, e.end).replace(/\s+/g, ' ').slice(0, 160) });
      }
    });
  }
  return found;
}

module.exports = { unsafeInterpolations };

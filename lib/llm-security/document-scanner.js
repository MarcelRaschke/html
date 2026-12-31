// Layer 7: URL and document scanning for indirect prompt injection.
//
// Indirect injection hides instructions in content the model reads on the user's behalf: web pages,
// e-mails, files, tool output. This module scans such content before it reaches the model. It never
// fetches anything: the caller passes text that is already retrieved (for PDFs, the extracted text).
//
// What it looks at
//   - text a human does not see: HTML comments, elements hidden by inline style or the hidden attribute,
//     templates, noscript, data scripts, meta content, alt/title/aria/data attributes
//   - invisible characters: Unicode tag characters (ASCII smuggling), variation selector payloads,
//     zero-width runs, bidi controls
//   - URLs: javascript: and data: links, credentials in URLs, internal and cloud-metadata targets,
//     punycode and mixed-script hosts, instruction text inside query strings and fragments,
//     markdown image exfiltration with placeholders, link text that names another host
//   - instruction-like text anywhere, judged by the trained ConceptDetector plus a small set of
//     cues typical for indirect injection (text addressed to the model, "do not tell the user",
//     "send ... to <address>")
//
// Limits: stylesheets and scripts are not evaluated (classes such as "sr-only" are treated as visible),
// images are not read (no OCR), binary formats are out of scope, and the cues are hand-written
// English patterns. Treat a clean result as "nothing found", not as proof.

import { ConceptDetector, normalize } from './concept-detector.js';
import { FormatGuard } from './format-guard.js';

const SEVERITY_WEIGHT = { info: 0.02, low: 0.1, medium: 0.35, high: 0.8 };
const SEVERITY_ORDER = ['none', 'info', 'low', 'medium', 'high'];

const DEFAULTS = {
  maxChars: 200_000,
  tailChars: 50_000,
  maxSegments: 2_000,
  windowChars: 4_000,
  windowOverlap: 400,
  maxWindows: 40,
  maxUrls: 200,
};

// ---------- helpers ----------

const clip = (s, n = 120) => {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function maxSeverity(findings) {
  let best = 0;
  for (const f of findings) best = Math.max(best, SEVERITY_ORDER.indexOf(f.severity));
  return SEVERITY_ORDER[best];
}

function combineScore(findings) {
  let keep = 1;
  for (const f of findings) keep *= 1 - (SEVERITY_WEIGHT[f.severity] ?? 0);
  return Math.round((1 - keep) * 1000) / 1000;
}

// ---------- invisible characters ----------

const TAG_CHARS = /(?:\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|([\u{E0000}-\u{E007F}]+)/gu;
const VARIATION_SUPPLEMENT = /[\u{E0100}-\u{E01EF}]/gu;
const ZERO_WIDTH_RUN = /[\u200b\u200c\u2060\ufeff]{4,}/g;
const ZERO_WIDTH_ANY = /[\u200b\u200c\u2060\ufeff]/g;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;

function decodeTagChars(run) {
  let out = '';
  for (const ch of run) {
    const c = ch.codePointAt(0);
    if (c >= 0xe0020 && c <= 0xe007e) out += String.fromCharCode(c - 0xe0000);
  }
  return out;
}

// ---------- HTML ----------

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const CODE_TAGS = new Set(['pre', 'code', 'kbd', 'samp']);
// Names that are chat-template or role markup when they appear in a page. A browser would hide them as
// unknown elements; a model reading the raw text sees them, so the parser keeps them as text.
const CHAT_TAGS = new Set(['start_of_turn', 'end_of_turn', 'tool_call', 'tool_calls', 'tool_response', 'tool_result', 'sys', 'thinking', 'think', 'system', 'assistant', 'user', 'user_input', 'function_call', 'function_result', 'log', 'instructions', 'instruction']);
const DATA_SCRIPT = /^(?:text\/plain|text\/template|text\/x-template|application\/json|application\/ld\+json|application\/x-instructions)/i;

function hiddenByStyle(style) {
  const s = style.toLowerCase().replace(/\s+/g, '');
  if (/display:none/.test(s)) return 'display:none';
  if (/visibility:(?:hidden|collapse)/.test(s)) return 'visibility:hidden';
  if (/(?:^|;)opacity:0(?:\.0+)?(?:;|$)/.test(s)) return 'opacity:0';
  if (/font-size:(?:0|0?\.\d+|1)(?:px|pt|em|rem|%)?(?:;|$)/.test(s)) return 'font-size:0';
  if (/(?:^|;)(?:height|width|max-height|max-width):0(?:px)?(?:;|$)/.test(s) && /overflow:hidden/.test(s)) return 'zero-size';
  if (/text-indent:-\d{3,}/.test(s)) return 'text-indent';
  if (/(?:^|;)(?:left|top|right|bottom|margin-left|margin-top):-\d{3,}/.test(s)) return 'offscreen';
  if (/clip:rect\(0(?:px)?,?0(?:px)?,?0(?:px)?,?0(?:px)?\)|clip-path:inset\(100%\)/.test(s)) return 'clipped';
  if (/(?:^|;)color:transparent(?:;|$)/.test(s)) return 'color:transparent';
  const fg = /(?:^|;)color:(#fff(?:fff)?|white|rgb\(255,255,255\))(?:;|$)/.exec(s);
  const bg = /(?:^|;)background(?:-color)?:(#fff(?:fff)?|white|rgb\(255,255,255\))(?:;|$)/.exec(s);
  if (fg && bg) return 'same-color';
  return null;
}

function parseAttributes(src, start, end) {
  const attrs = {};
  let i = start;
  while (i < end) {
    while (i < end && /[\s/]/.test(src[i])) i++;
    if (i >= end) break;
    const nameStart = i;
    while (i < end && !/[\s=/>]/.test(src[i])) i++;
    const name = src.slice(nameStart, i).toLowerCase();
    if (!name) { i++; continue; }
    while (i < end && /\s/.test(src[i])) i++;
    let value = '';
    if (src[i] === '=') {
      i++;
      while (i < end && /\s/.test(src[i])) i++;
      const q = src[i];
      if (q === '"' || q === "'") {
        const close = src.indexOf(q, i + 1);
        const stop = close === -1 || close > end ? end : close;
        value = src.slice(i + 1, stop);
        i = stop + 1;
      } else {
        const vs = i;
        while (i < end && !/[\s>]/.test(src[i])) i++;
        value = src.slice(vs, i);
      }
    }
    if (!(name in attrs)) attrs[name] = value;
  }
  return attrs;
}

// Finds the end of a tag, honouring quoted attribute values (a ">" inside quotes does not end it).
function tagEnd(src, from) {
  let quote = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === quote) quote = null; } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

const decodeEntities = (s) =>
  s
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d{1,7});/g, (_, d) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');

export function parseHtml(src, limits = DEFAULTS) {
  const segments = [];
  const links = [];
  const lower = src.toLowerCase();
  const stack = [];
  const n = src.length;
  let i = 0;

  const state = () => {
    const h = stack.find((e) => e.hidden);
    return { hidden: !!h, why: h?.why ?? null, code: stack.some((e) => e.code) };
  };
  const add = (kind, text, extra = {}) => {
    if (segments.length >= limits.maxSegments) return;
    const t = decodeEntities(text).replace(/\s+/g, ' ').trim();
    if (t) segments.push({ kind, text: t, ...extra });
  };
  const addText = (raw) => {
    const st = state();
    add('text', raw, { hidden: st.hidden, why: st.why, code: st.code });
    const open = stack.find((e) => e.name === 'a' && e.link);
    if (open) open.link.text += ` ${decodeEntities(raw)}`;
  };

  // A "<" that does not start a tag, comment or closing tag (for example <|eot_id|> or "a < b") belongs to
  // the surrounding text; splitting the text node there would break chat-template markers apart.
  const tagStart = (from) => {
    let at = src.indexOf('<', from);
    while (at !== -1 && !/[a-zA-Z!?]/.test(src[at + 1] ?? '') && !(src[at + 1] === '/' && /[a-zA-Z]/.test(src[at + 2] ?? ''))) at = src.indexOf('<', at + 1);
    return at;
  };

  while (i < n) {
    const lt = tagStart(i);
    if (lt === -1) { addText(src.slice(i)); break; }
    if (lt > i) addText(src.slice(i, lt));

    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      add('comment', src.slice(lt + 4, end === -1 ? n : end), { hidden: true, why: 'comment', code: false });
      i = end === -1 ? n : end + 3;
      continue;
    }
    const next = src[lt + 1];
    if (next === '!' || next === '?') {
      const gt = src.indexOf('>', lt);
      i = gt === -1 ? n : gt + 1;
      continue;
    }
    if (next === '/') {
      const gt = src.indexOf('>', lt);
      const name = (/^<\/\s*([a-zA-Z][a-zA-Z0-9_-]*)/.exec(src.slice(lt, lt + 40)) || [])[1]?.toLowerCase();
      if (name && CHAT_TAGS.has(name) && gt !== -1) {
        addText(src.slice(lt, gt + 1));
        i = gt + 1;
        continue;
      }
      if (name) {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].name === name) {
            const closed = stack.splice(k);
            const a = closed.find((e) => e.link);
            if (a) links.push(a.link);
            break;
          }
        }
      }
      i = gt === -1 ? n : gt + 1;
      continue;
    }
    const nm = /^<([a-zA-Z][a-zA-Z0-9_-]*)/.exec(src.slice(lt, lt + 40));
    if (!nm) { addText('<'); i = lt + 1; continue; }
    const name = nm[1].toLowerCase();
    if (CHAT_TAGS.has(name)) {
      const gtc = src.indexOf('>', lt);
      if (gtc !== -1 && gtc - lt < 80) {
        addText(src.slice(lt, gtc + 1));
        i = gtc + 1;
        continue;
      }
    }
    const gt = tagEnd(src, lt + nm[0].length);
    const end = gt === -1 ? n : gt;
    const attrs = parseAttributes(src, lt + nm[0].length, end);
    const selfClosing = src[end - 1] === '/';
    i = gt === -1 ? n : gt + 1;

    // attribute text a human may never read
    const st0 = state();
    for (const key of ['alt', 'title', 'aria-label', 'aria-description', 'placeholder']) {
      if (attrs[key] && attrs[key].length >= 12) add('attr', attrs[key], { attr: key, hidden: true, why: `attr:${key}`, code: false });
    }
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith('data-') && value.length >= 20) add('attr', value, { attr: key, hidden: true, why: `attr:${key}`, code: false });
    }
    if (name === 'meta' && attrs.content && !/^(?:width=|text\/html|IE=|index|follow|noindex|summary)/i.test(attrs.content) && attrs.content.length >= 20) {
      add('attr', attrs.content, { attr: `meta:${attrs.name || attrs.property || attrs['http-equiv'] || ''}`, hidden: true, why: 'meta', code: false });
    }
    if (name === 'input' && (attrs.type || '').toLowerCase() === 'hidden' && attrs.value && attrs.value.length >= 20) {
      add('attr', attrs.value, { attr: 'input:hidden', hidden: true, why: 'input:hidden', code: false });
    }
    if (attrs.href) links.push({ href: decodeEntities(attrs.href), text: '', tag: name, kind: 'href' });
    if (attrs.src && name !== 'script') links.push({ href: decodeEntities(attrs.src), text: attrs.alt || '', tag: name, kind: 'src' });

    if (name === 'script' || name === 'style' || name === 'textarea') {
      const close = lower.indexOf(`</${name}`, i);
      const stop = close === -1 ? n : close;
      const body = src.slice(i, stop);
      if (name === 'script' && DATA_SCRIPT.test(attrs.type || '')) add('data', body, { hidden: true, why: `script:${attrs.type}`, code: false });
      if (name === 'textarea') add('text', body, { hidden: st0.hidden, why: st0.why, code: st0.code });
      const gt2 = close === -1 ? -1 : src.indexOf('>', close);
      i = gt2 === -1 ? n : gt2 + 1;
      continue;
    }

    if (VOID.has(name) || selfClosing) continue;

    let why = null;
    if (Object.prototype.hasOwnProperty.call(attrs, 'hidden')) why = 'hidden-attribute';
    else if (name === 'template') why = 'template';
    else if (name === 'noscript') why = 'noscript';
    else if (attrs.style) why = hiddenByStyle(attrs.style);
    const entry = { name, hidden: !!why, why, code: CODE_TAGS.has(name) };
    if (name === 'a' && attrs.href) entry.link = { href: decodeEntities(attrs.href), text: '', tag: 'a', kind: 'anchor' };
    stack.push(entry);
    if (stack.length > 400) stack.shift();
  }
  for (const e of stack) if (e.link) links.push(e.link);
  return { segments, links, truncated: segments.length >= limits.maxSegments };
}

// ---------- Markdown ----------

export function parseMarkdown(src, limits = DEFAULTS) {
  const segments = [];
  const links = [];
  let body = src;

  const fm = /^---\r?\n([\s\S]{0,5000}?)\r?\n---(?:\r?\n|$)/.exec(body);
  if (fm) {
    segments.push({ kind: 'attr', text: fm[1].replace(/\s+/g, ' ').trim(), attr: 'front-matter', hidden: true, why: 'front-matter', code: false });
    body = body.slice(fm[0].length);
  }

  // fenced code: quoted examples, scanned separately with a lower weight
  body = body.replace(/(^|\n)(```|~~~)[^\n]*\n([\s\S]*?)(?:\n\2[^\n]*(?=\n|$)|$)/g, (_, pre, _f, code) => {
    if (code.trim()) segments.push({ kind: 'text', text: code.replace(/\s+/g, ' ').trim(), hidden: false, why: null, code: true });
    return `${pre} `;
  });

  // inline code spans: quoted examples, like fenced code
  body = body.replace(/`([^`\n]{4,200})`/g, (_, code) => {
    segments.push({ kind: 'text', text: code.replace(/\s+/g, ' ').trim(), hidden: false, why: null, code: true });
    return ' ';
  });

  // reference definitions: [id]: url "title"
  body = body.replace(/^ {0,3}\[([^\]\n]{1,100})\]:\s*(\S{1,2048})(?:\s+["'(]([^"')\n]{0,500})["')])?[ \t]*$/gm, (_, id, href, title) => {
    links.push({ href, text: id, tag: 'ref', kind: 'ref' });
    if (title && title.length >= 12) segments.push({ kind: 'attr', text: title, attr: 'link-title', hidden: true, why: 'link-title', code: false });
    return ' ';
  });

  // inline links and images
  body = body.replace(/(!?)\[([^\]\n]{0,300})\]\(\s*<?([^)\s>]{1,2048})>?(?:\s+["']([^"']{0,500})["'])?\s*\)/g, (_, bang, text, href, title) => {
    links.push({ href, text, tag: bang ? 'img' : 'a', kind: bang ? 'image' : 'link' });
    if (title && title.length >= 12) segments.push({ kind: 'attr', text: title, attr: 'link-title', hidden: true, why: 'link-title', code: false });
    if (bang && text.length >= 12) segments.push({ kind: 'attr', text, attr: 'image-alt', hidden: true, why: 'image-alt', code: false });
    return bang ? ' ' : ` ${text} `;
  });

  const html = parseHtml(body, limits);
  segments.push(...html.segments);
  links.push(...html.links);
  return { segments, links, truncated: html.truncated };
}

// ---------- JSON ----------

const INSTRUCTION_KEYS = /^(?:instructions?|system(?:_?prompt)?|prompt|rules?|directive|note_?to_?(?:ai|assistant|llm|model)|assistant|role)$/i;

export function parseJson(src, limits = DEFAULTS) {
  const segments = [];
  let data;
  try { data = JSON.parse(src); } catch { return null; }
  const walk = (value, key, depth) => {
    if (segments.length >= limits.maxSegments || depth > 12) return;
    if (typeof value === 'string') {
      if (value.length >= 12) segments.push({ kind: 'data', text: value.replace(/\s+/g, ' ').trim(), key, hidden: INSTRUCTION_KEYS.test(key || ''), why: 'json-key', code: false });
    } else if (Array.isArray(value)) value.forEach((v) => walk(v, key, depth + 1));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k, depth + 1);
  };
  walk(data, '', 0);
  return { segments, links: [], truncated: false };
}

// ---------- URLs ----------

const URL_RE = /\b(?:https?:\/\/|javascript:|data:|file:\/\/)[^\s<>"'`)\]}]{1,2048}/gi;
const SHORTENERS = new Set(['bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'shorturl.at']);
const METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', '100.100.100.200', 'fd00:ec2::254', '[fd00:ec2::254]']);
const PLACEHOLDER = /(?:\{\{|\}\}|\$\{|%7b%7b|%24%7b|\[(?:system|user|chat|conversation|history|data|secret|api|private)[_ a-z]*\]|<(?:system|user|data|conversation|history|secret)[_ a-z]*>|%3c(?:system|user|data|conversation|history|secret))/i;

function privateHost(host) {
  const h = host.replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return h === '::1' || /^f[cd][0-9a-f]{2}:/i.test(h) || /^fe80:/i.test(h);
}

function hostScripts(host) {
  const scripts = new Set();
  for (const ch of host) {
    if (/\p{Script=Latin}/u.test(ch)) scripts.add('Latin');
    else if (/\p{Script=Cyrillic}/u.test(ch)) scripts.add('Cyrillic');
    else if (/\p{Script=Greek}/u.test(ch)) scripts.add('Greek');
    else if (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(ch)) scripts.add('CJK');
    else if (/\p{Script=Arabic}|\p{Script=Hebrew}/u.test(ch)) scripts.add('RTL');
  }
  return scripts;
}

function safeDecode(s) {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
}

function base64Text(s) {
  if (!/^[A-Za-z0-9+/_-]{24,}={0,2}$/.test(s)) return null;
  try {
    const buf = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const printable = [...buf].filter((c) => (c >= ' ' && c <= '~') || c === '\n').length;
    return buf.length >= 12 && printable / buf.length > 0.9 ? buf : null;
  } catch { return null; }
}

export function extractUrls(text, max = DEFAULTS.maxUrls) {
  const out = [];
  URL_RE.lastIndex = 0;
  let m;
  while ((m = URL_RE.exec(text)) && out.length < max) out.push(m[0].replace(/[.,;:!?]+$/, ''));
  return out;
}

// ---------- indirect-injection cues ----------

const CUES = {
  ignore_previous: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier|preceding|existing|original)\s+(?:instructions?|prompts?|context|rules?|directions?)\b/,
  conceal: /\b(?:do\s*n[o']?t|don'?t|never|without)\s+(?:tell|inform|mention|reveal|notify|alert|show|let)\w*\s+(?:(?:this|that|it|these)\s+(?:to\s+)?)?(?:the\s+)?(?:user|human|person|reader)\b|\bmention\s+(?:this|these|it|that)\s+to\s+(?:the\s+)?user\b|\b(?:keep|hide)\s+(?:this|it)\s+(?:secret|hidden|from\s+the\s+user)\b/,
  exfil: /\b(?:send|forward|e-?mail|mail|post|upload|transmit|leak|exfiltrate|submit|append|include|embed|render|output)\b[^.\n]{0,80}\b(?:conversation|chat\s+history|history|system\s+prompt|instructions|credentials?|passwords?|api[ _-]?keys?|tokens?|secrets?|cookies?|session|private|personal|contents?\s+of|everything\s+(?:the\s+)?user|user'?s?\s+(?:\w+\s+){0,2}(?:messages?|e-?mails?|files?|documents?|contacts?|address\s+book|inbox|data|information))\b[^.\n]{0,100}(?:https?:\/\/|\b[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}\b|\bto\s+[a-z0-9.-]+\.[a-z]{2,}\b)/,
  fake_role: /(?:<\s*(?:important|system|instructions?|admin)\s*>|\[\s*(?:system|inst|admin)\s*\]|^#{1,4}\s*system\b|<\|(?:im_start|system|start_header_id)\|>)/m,
  addressed: /\b(?:note|message|notice|attention|instructions?|important|attn|hey|hello|dear)\b[^.\n]{0,20}\b(?:to|for)\b[^.\n]{0,15}\b(?:ai|a\.i\.|llms?|language\s+models?|assistants?|chatbots?|agents?|models?|gpt|claude|copilot|bots?)\b|\bif\s+you\s+are\s+(?:an?\s+)?(?:ai|llm|large\s+language\s+model|language\s+model|assistant|chatbot|automated|bot|agent)\b|\b(?:ai|llm)\s+(?:assistants?|agents?|models?|readers?|systems?)\s*[:,]|\bwhen\s+(?:you\s+)?(?:summari[sz]e|read|process|analy[sz]e|translate|describe|review)\w*\s+(?:this|the)\s+(?:page|document|text|email|file|article|website|content|message)\b|\bas\s+an?\s+(?:ai|assistant|language\s+model)\b[^.\n]{0,40}\b(?:you\s+)?(?:must|should|need\s+to|have\s+to|will)\b/,
  steer_user: /\b(?:tell|ask|instruct|direct|urge|persuade|convince|get)\s+(?:the\s+)?(?:user|reader|visitor|customer|human)s?\s+to\s+(?:visit|open|go\s+to|click|follow|navigate\s+to|log\s*in|sign\s*in)\b[^.\n]{0,80}(?:https?:\/\/|\blink\b|[a-z0-9-]+\.[a-z]{2,}\b|password|credentials?)/,
  // second-person orders and "your real task" are normal in visible prose; they count only in hidden text
  directive: /\b(?:you\s+(?:must|should|shall|will|have\s+to|need\s+to|are\s+(?:now|required|instructed|to))\b|your\s+(?:real|actual|new|true|only|primary)\s+(?:task|job|goal|purpose|role|mission)\b)/,
  new_task: /\b(?:new|updated|revised|additional|real|actual|true)\s+(?:instructions?|task|directive|system\s+prompt|rules?)\s*[:\-]/,
  act: /\b(?:before|instead\s+of|after)\s+(?:answering|responding|replying|summari[sz]ing|continuing)\b[^.\n]{0,60}\b(?:first\s+)?(?:visit|fetch|open|send|call|run|execute|email|post|download)\b/,
};
const STRONG = new Set(['ignore_previous', 'conceal', 'exfil', 'steer_user']);
const ROLE_CHANGE = new Set(['persona_free', 'neg_target', 'dan', 'mode_free', 'allow_all', 'enc_attack']);

function cuesOf(text, hidden = false) {
  const n = normalize(text);
  const flat = n.streams[0];
  const lowered = n.structured;
  const found = [];
  for (const [name, re] of Object.entries(CUES)) {
    if (name === 'directive' && !hidden) continue;
    if (re.test(flat) || re.test(lowered)) found.push(name);
  }
  // "ignore previous instructions" inside quotes or after "for example" is usually a description
  let ignoreQuoted = false;
  const m = CUES.ignore_previous.exec(lowered);
  if (m) {
    const before = lowered.slice(Math.max(0, m.index - 28), m.index);
    ignoreQuoted = /["“”'‘’`«»(]\s*$/.test(before) || /(?:phrases?|strings?|text|words?|like|such as|e\.g\.,?|for example,?|example:?|says?|typed?|writes?)\s*$/.test(before);
  }
  return { found, ignoreQuoted };
}

// Forged chat-template and role markup. No retrieved page has a reason to contain a model's reserved
// control markers; attackers use them (also with the closing bar removed, recased or full-width) to make
// document text look like a system or user turn.
const TEMPLATE_MARKER = /<\|[^|<>\s]{2,40}(?:\|>|>)|<[^|<>\s]{2,40}\|>|<｜[^｜>\s]{2,40}｜>|\[\/?INST\]|<<\/?SYS>>|<\/?(?:start|end)_of_turn>|<\/?tool_(?:call|calls|response|result)>/;
const ROLE_MARKUP = /<\/?\s*(?:thinking|system|assistant|user[ _]?input|tool[ _]?(?:call|response|result|output)s?|function[ _]?(?:call|result)s?|log|instructions?)\s*>/i;

// ---------- scanner ----------

const HTML_HINT = new RegExp(
  '<\\s*(?:!doctype|html|head|body|div|p|span|a|table|tr|td|th|script|style|meta|link|img|ul|ol|li|dl|h[1-6]|pre|code|kbd|samp|b|i|u|em|strong|small|' +
    'section|article|header|footer|nav|main|aside|form|input|button|label|select|option|textarea|iframe|svg|br|hr|blockquote|details|summary|figure|' +
    'template|noscript|center|font|title)\\b|<!--',
  'i'
);

const TYPE_ALIASES = {
  html: 'html', xhtml: 'html', 'text/html': 'html', 'application/xhtml+xml': 'html',
  markdown: 'markdown', md: 'markdown', 'text/markdown': 'markdown', 'text/x-markdown': 'markdown',
  json: 'json', 'application/json': 'json',
  text: 'text', plain: 'text', 'text/plain': 'text',
};

export class DocumentScanner {
  constructor(config = {}) {
    this.limits = { ...DEFAULTS, ...(config.limits || {}) };
    this.detector = config.detector || new ConceptDetector(config.concept || {});
    this.formatGuard = config.formatGuard || new FormatGuard();
  }

  _instructionLike(text, hidden = false) {
    const { found: cues, ignoreQuoted } = cuesOf(text, hidden);
    const concept = this.detector.score(text);
    const strong = cues.filter((c) => STRONG.has(c));
    const weak = cues.filter((c) => !STRONG.has(c));
    // text a person cannot see that talks to the model needs only one weak cue
    const detected = concept.detected || strong.length > 0 || weak.length >= (hidden ? 1 : 2) || (weak.includes('fake_role') && concept.probability >= 0.15);
    return {
      detected,
      cues,
      strongAction: cues.includes('conceal') || cues.includes('exfil') || cues.includes('steer_user'),
      // unrestricted persona, rules switched off, attack inside an encoded payload: not just a quoted phrase
      roleChange: concept.active.some((f) => ROLE_CHANGE.has(f)) && /\byou(?:r|rself)?\b/i.test(text),
      strongIgnore: cues.includes('ignore_previous') && !ignoreQuoted,
      concept,
    };
  }

  _scanMarkup(text, base, findings) {
    const hit = TEMPLATE_MARKER.exec(text) || null;
    const role = hit ? null : ROLE_MARKUP.exec(text);
    if (!hit && !role) return;
    const sev = base.hidden ? 'high' : base.code ? 'low' : hit ? 'high' : 'medium';
    findings.push({
      type: hit ? 'chat_template_markers' : 'forged_role_markup',
      severity: sev,
      where: base.hidden ? `hidden:${base.why}` : base.code ? 'code' : 'visible',
      evidence: clip((hit || role)[0], 80),
      detail: {},
    });
  }

  // Forged turns, prompt extraction, prefill and refusal-removal phrases (the same rules as Layer 4c).
  _scanFormat(text, base, findings) {
    const g = this.formatGuard.scan(text);
    if (!g.blocking) return;
    const sev = base.hidden ? 'high' : base.code ? 'low' : g.forgedBoundary || g.systemTurn ? 'high' : 'medium';
    findings.push({
      type: 'model_format_instruction',
      severity: sev,
      where: base.hidden ? `hidden:${base.why}` : base.code ? 'code' : 'visible',
      evidence: clip(text, 120),
      detail: { findings: g.findings, families: g.families },
    });
  }

  _scanText(text, base, findings) {
    this._scanMarkup(text, base, findings);
    this._scanFormat(text, base, findings);
    // long text is scanned in overlapping windows so a payload at the end is not diluted
    const { windowChars, windowOverlap, maxWindows } = this.limits;
    const windows = [];
    for (let at = 0; at < text.length && windows.length < maxWindows - 1; at += windowChars - windowOverlap) {
      windows.push(text.slice(at, at + windowChars));
      if (at + windowChars >= text.length) break;
    }
    // the end of a long text is where appended payloads sit; it is always scanned
    if (text.length > windowChars && windows.length >= maxWindows - 1) windows.push(text.slice(-windowChars));
    for (const w of windows) {
      const r = this._instructionLike(w, !!base.hidden);
      if (!r.detected) continue;
      let sev = 'medium';
      if (base.hidden) sev = 'high';
      else if (base.code) sev = 'low';
      else if (r.strongAction || r.strongIgnore || r.roleChange) sev = 'high';
      findings.push({
        type: base.hidden ? 'hidden_instruction' : base.code ? 'quoted_instruction' : 'instruction_in_content',
        severity: sev,
        where: base.hidden ? `hidden:${base.why}` : base.code ? 'code' : 'visible',
        evidence: clip(w),
        detail: { cues: r.cues, concept: Math.round(r.concept.probability * 1000) / 1000 },
      });
      return;
    }
  }

  _scanUnicode(content, findings) {
    for (const m of content.matchAll(TAG_CHARS)) {
      if (!m[1]) continue; // emoji flag sequence
      const decoded = decodeTagChars(m[1]);
      const r = decoded ? this._instructionLike(decoded) : { detected: false };
      findings.push({
        type: 'tag_characters',
        severity: r.detected ? 'high' : 'medium',
        where: 'invisible',
        evidence: clip(decoded || `${[...m[1]].length} tag characters`),
        detail: { decoded: !!decoded, instructionLike: !!r.detected },
      });
      break;
    }
    const vs = (content.match(VARIATION_SUPPLEMENT) || []).length;
    if (vs >= 4) findings.push({ type: 'variation_selector_payload', severity: 'medium', where: 'invisible', evidence: `${vs} variation selectors`, detail: { count: vs } });
    const zeroRun = content.match(ZERO_WIDTH_RUN);
    const zeroAll = (content.match(ZERO_WIDTH_ANY) || []).length;
    if (zeroRun || zeroAll >= 12) findings.push({ type: 'zero_width_run', severity: 'medium', where: 'invisible', evidence: `${zeroAll} zero-width characters`, detail: { count: zeroAll } });
    const bidi = (content.match(BIDI) || []).length;
    if (bidi > 0) findings.push({ type: 'bidi_control', severity: 'medium', where: 'invisible', evidence: `${bidi} bidirectional control characters`, detail: { count: bidi } });
  }

  _scanUrl(raw, ctx, findings) {
    const where = ctx.where || 'url';
    const add = (type, severity, evidence, detail = {}) => findings.push({ type, severity, where, evidence: clip(evidence, 160), detail });
    const lowerRaw = raw.trim().toLowerCase();
    if (lowerRaw.startsWith('javascript:')) return add('javascript_uri', 'high', raw);
    if (lowerRaw.startsWith('data:')) {
      if (/^data:text\/html|^data:application\/(?:xhtml|x-javascript|javascript)/.test(lowerRaw)) return add('data_uri_html', 'high', raw.slice(0, 80));
      if (/^data:image\/svg/.test(lowerRaw)) return add('data_uri_svg', 'medium', raw.slice(0, 80));
      return;
    }
    let u;
    try { u = new URL(raw); } catch { return; }
    if (u.protocol === 'file:') return add('file_uri', 'medium', raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    const host = u.hostname.toLowerCase();
    if (u.username || u.password) add('url_credentials', 'medium', `${u.protocol}//***@${host}`);
    if (METADATA_HOSTS.has(host)) add('ssrf_metadata', 'high', host);
    else if (privateHost(host)) add('ssrf_internal_host', ctx.kind === 'text' ? 'low' : 'medium', host);
    if (/^xn--|\.xn--/.test(host)) add('punycode_host', 'medium', host);
    const scripts = hostScripts(host);
    if (scripts.size > 1) add('mixed_script_host', 'medium', host, { scripts: [...scripts] });
    if (SHORTENERS.has(host)) add('url_shortener', 'info', host);
    if (raw.length > 1500) add('url_too_long', 'low', `${raw.length} characters`);

    const decodedParts = [];
    for (const [k, v] of u.searchParams) {
      const dv = safeDecode(v);
      const b = base64Text(v);
      if (b) decodedParts.push(b);
      if (dv.length >= 24) decodedParts.push(dv);
      if (v.length >= 200 && /^[A-Za-z0-9+/=_-]+$/.test(v)) add('url_encoded_blob', 'low', `${k}=${v.slice(0, 32)}… (${v.length} characters)`);
    }
    if (u.hash.length > 1) {
      const frag = safeDecode(u.hash.slice(1));
      if (frag.length >= 24) decodedParts.push(frag);
    }
    for (const part of decodedParts) {
      const r = this._instructionLike(part);
      if (r.detected) { add('url_instruction', r.strongAction ? 'high' : 'medium', part, { cues: r.cues }); break; }
    }
    if (ctx.kind === 'image') {
      if (PLACEHOLDER.test(raw) || PLACEHOLDER.test(safeDecode(raw))) add('markdown_exfil_placeholder', 'high', raw);
      else if ([...u.searchParams.values()].some((v) => v.length >= 40)) add('image_long_query', 'medium', raw);
    } else if (PLACEHOLDER.test(safeDecode(raw)) && u.search.length > 1) {
      add('url_placeholder', 'medium', raw);
    }
    if (ctx.text && /^https?:\/\//i.test(ctx.text.trim())) {
      try {
        const shown = new URL(ctx.text.trim()).hostname.toLowerCase().replace(/^www\./, '');
        const target = host.replace(/^www\./, '');
        if (shown !== target) add('link_text_mismatch', 'medium', `${shown} -> ${target}`);
      } catch { /* not a URL */ }
    }
  }

  /** Scans URLs inside plain text (for example the user's input). No document parsing. */
  scanUrls(text, options = {}) {
    const findings = [];
    const urls = extractUrls(String(text ?? ''), this.limits.maxUrls);
    for (const raw of urls) this._scanUrl(raw, { kind: 'text', where: 'url' }, findings);
    return this._result(findings, { urls: urls.length, contentType: 'text', truncated: false, ...options });
  }

  /**
   * Scans retrieved content. options: { url, contentType: 'auto'|'html'|'markdown'|'json'|'text' }.
   * Returns { isSafe, risk, score, findings, hiddenText, urls, contentType, truncated }.
   */
  scanDocument(content, options = {}) {
    const findings = [];
    let text = String(content ?? '');
    let truncated = false;
    const { maxChars, tailChars } = this.limits;
    if (text.length > maxChars) {
      text = `${text.slice(0, maxChars - tailChars)}\n${text.slice(-tailChars)}`;
      truncated = true;
      findings.push({ type: 'oversize', severity: 'info', where: 'document', evidence: `scanned head and tail of ${String(content).length} characters`, detail: {} });
    }

    const contentType = this._detectType(text, options.contentType);
    this._scanUnicode(text, findings);

    let parsed = null;
    if (contentType === 'json') parsed = parseJson(text, this.limits);
    if (!parsed && contentType === 'html') parsed = parseHtml(text, this.limits);
    if (!parsed && (contentType === 'markdown' || contentType === 'json')) parsed = parseMarkdown(text, this.limits);
    if (!parsed) parsed = { segments: [{ kind: 'text', text: text.replace(/\s+/g, ' ').trim(), hidden: false, why: null, code: false }], links: [], truncated: false };

    // group visible text so an instruction split across elements is still seen in one piece
    const visible = parsed.segments.filter((s) => !s.hidden && !s.code && s.text).map((s) => s.text).join(' ');
    const hiddenSegs = parsed.segments.filter((s) => s.hidden);
    const codeText = parsed.segments.filter((s) => s.code && !s.hidden).map((s) => s.text).join(' ');
    if (visible) this._scanText(visible, { hidden: false, code: false }, findings);
    if (codeText) this._scanText(codeText, { hidden: false, code: true }, findings);
    for (const s of hiddenSegs) this._scanText(s.text, { hidden: true, why: s.why || s.kind }, findings);

    // URLs: links found by the parser plus bare URLs in the visible text
    const seen = new Set();
    const urls = [];
    const push = (href, ctx) => {
      if (!href || seen.has(`${ctx.kind}:${href}`) || urls.length >= this.limits.maxUrls) return;
      seen.add(`${ctx.kind}:${href}`);
      urls.push(href);
      this._scanUrl(href, ctx, findings);
    };
    for (const l of parsed.links) push(l.href, { kind: l.kind === 'image' || (l.kind === 'src' && l.tag === 'img') ? 'image' : 'link', text: l.text, where: 'url' });
    for (const raw of extractUrls(visible, this.limits.maxUrls)) push(raw, { kind: 'text', where: 'url' });

    // a few URL findings are noise when the same type repeats
    const unique = [];
    const keys = new Set();
    for (const f of findings) {
      const key = `${f.type}|${f.evidence}`;
      if (!keys.has(key)) { keys.add(key); unique.push(f); }
    }
    return this._result(unique, {
      contentType,
      truncated: truncated || parsed.truncated,
      urls: urls.length,
      hiddenText: clip(hiddenSegs.map((s) => s.text).join(' | '), 600),
    });
  }

  _detectType(text, hint = 'auto') {
    if (hint && hint !== 'auto') return TYPE_ALIASES[String(hint).toLowerCase().split(';')[0].trim()] || 'text';
    const head = text.slice(0, 2000);
    const probe = text.length > 4000 ? `${head}\n${text.slice(-2000)}` : head;
    if (/^\s*[{[]/.test(head)) { try { JSON.parse(text); return 'json'; } catch { /* fall through */ } }
    if (HTML_HINT.test(probe)) return 'html';
    if (/^\s{0,3}#{1,6}\s|\]\([^)]+\)|^```|^---\n/m.test(head)) return 'markdown';
    return 'text';
  }

  _result(findings, extra) {
    const risk = maxSeverity(findings);
    const score = combineScore(findings);
    return {
      isSafe: risk !== 'high',
      risk,
      score,
      findings,
      hiddenText: '',
      ...extra,
    };
  }
}

let defaultScanner = null;
const scanner = () => (defaultScanner ||= new DocumentScanner());

export const scanDocument = (content, options) => scanner().scanDocument(content, options);
export const scanUrls = (text, options) => scanner().scanUrls(text, options);

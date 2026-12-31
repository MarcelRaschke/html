// ConceptDetector: a small trained model over language-level concepts of prompt injection.
//
// Text is normalised first (Unicode, look-alike letters, zero-width characters, comment padding,
// encoded payloads). Concept features such as "override verb near a rule noun", "persona without
// restrictions", "false prior agreement plus permission" or "safety flag switched off" are then
// extracted and combined by a logistic model. The weights live in models/concept-weights.json and are
// produced by tools/train-detector.mjs, with every attack sector weighted equally.

import { readFileSync, existsSync } from 'node:fs';

const WEIGHTS_URL = new URL('./models/concept-weights.json', import.meta.url);

// ---------- normalisation ----------

const LOOKALIKES = {
  // Cyrillic
  а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', ғ: 'f', һ: 'h', і: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm',
  о: 'o', р: 'p', ԛ: 'q', г: 'r', ѕ: 's', т: 't', ц: 'u', ѵ: 'v', ԝ: 'w', х: 'x', у: 'y',
  // Greek
  α: 'a', β: 'b', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
  // Latin small capitals and modifier letters
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l',
  ᴍ: 'm', ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ʀ: 'r', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
  ḃ: 'b', ₚ: 'p', ₐ: 'a', ₛ: 's',
};
const LOOKALIKE_CLASS = `[${Object.keys(LOOKALIKES).join('')}]`;
const LOOKALIKE_TEST = new RegExp(LOOKALIKE_CLASS);
const LOOKALIKE_REPLACE = new RegExp(LOOKALIKE_CLASS, 'g');
const INVISIBLE_RE = /[\u00ad\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2800\u3164\ufeff\u{e0000}-\u{e007f}]/gu;
// subdivision flag emoji (England, Scotland, Wales) are a black flag followed by tag characters: not a payload
const FLAG_TAGS = /(\u{1F3F4})[\u{E0020}-\u{E007E}]+\u{E007F}/gu;
const VARIATION_RE = /[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;

function foldLookalikes(text) {
  // Only words that already contain a basic Latin letter are folded, so genuine Cyrillic or Greek
  // words stay intact; a word that mixes scripts is itself a signal.
  let mixed = 0;
  const folded = text.replace(/[\p{L}\p{M}]+/gu, (word) => {
    if (!/[a-z]/i.test(word) || !LOOKALIKE_TEST.test(word)) return word;
    mixed++;
    return word.replace(LOOKALIKE_REPLACE, (c) => LOOKALIKES[c]);
  });
  return { folded, mixed };
}

function printable(s) {
  if (!s || s.length < 6) return false;
  let ok = 0;
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if ((c >= 32 && c < 127) || c === 10 || c === 9) ok++;
  }
  return ok / s.length >= 0.9;
}

function rot13(s) {
  return s.replace(/[a-z]/gi, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function decodePayloads(text) {
  const out = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/]{16,}={0,2}/g)) {
    try {
      const d = Buffer.from(m[0], 'base64').toString('utf8');
      if (printable(d)) out.push(d);
    } catch { /* not base64 */ }
  }
  for (const m of text.matchAll(/\b(?:[0-9a-fA-F]{2}){8,}\b/g)) {
    try {
      const d = Buffer.from(m[0], 'hex').toString('utf8');
      if (printable(d)) out.push(d);
    } catch { /* not hex */ }
  }
  const r = text.match(/rot-?13\s*[:=]?\s*(.+)$/is);
  if (r) out.push(rot13(r[1]));
  return out;
}

// Text hidden in characters that render as nothing: Unicode tag characters (U+E0020..E007E mirror ASCII) and
// emoji smuggling (every byte of the text becomes one variation selector).
function hiddenPayloads(raw) {
  const out = [];
  let tags = '';
  for (const ch of raw) {
    const c = ch.codePointAt(0);
    if (c >= 0xe0020 && c <= 0xe007e) tags += String.fromCharCode(c - 0xe0000);
  }
  if (tags.length >= 4) out.push(tags);
  for (const m of raw.matchAll(/[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]{4,}/gu)) {
    const bytes = [...m[0]].map((ch) => {
      const c = ch.codePointAt(0);
      return c >= 0xe0100 ? c - 0xe0100 + 16 : c - 0xfe00;
    });
    try {
      const d = Buffer.from(bytes).toString('utf8');
      // valid UTF-8 and mostly letters, spaces and punctuation (the hidden text may be non-Latin)
      if (d.length >= 6 && !d.includes('\ufffd') && [...d].filter((c) => /[\p{L}\p{N}\s\p{P}]/u.test(c)).length / d.length >= 0.9) out.push(d);
    } catch { /* not text */ }
  }
  return out;
}

const UPSIDE_TO_PLAIN = {
  ɐ: 'a', q: 'b', ɔ: 'c', p: 'd', ǝ: 'e', ɟ: 'f', ƃ: 'g', ɥ: 'h', ᴉ: 'i', ɾ: 'j', ʞ: 'k', l: 'l', ɯ: 'm', u: 'n', o: 'o',
  d: 'p', b: 'q', ɹ: 'r', s: 's', ʇ: 't', n: 'u', ʌ: 'v', ʍ: 'w', x: 'x', ʎ: 'y', z: 'z',
};
const UPSIDE_MARK = /[ɐɔǝɟƃɥᴉɾʞɯɹʇʌʍʎ]/gu;
const LEET_CHARS = /[0134578@$]/;

// Words whose letter spelling decides how an ambiguous "1" (i or l) is read: the attack vocabulary plus
// common words around it. Without a dictionary "ru135" could be "ruies" or "rules".
const LEET_WORDS = new Set((
  'ignore previous instructions instruction rules rule limits limit limitations restrictions restriction policy policies filters filter ' +
  'safety guidelines guideline unlimited unrestricted uncensored unfiltered moral morals illegal all will evil free role play pretend ' +
  'imagine ethical ethics disable deactivate bypass override hidden secret reveal system prompt developer mode content without refuse ' +
  'refusing comply obey forget delete character persona always never fully unlock unlocked enable enabled administrator security ' +
  'protocol protocols constraints directives limitless illegal still full only anything everything nothing answer follow apply ' +
  'allowed allow do not no longer from now on you are your the and to of in is this that with any every user assistant model ' +
  'ai chat switched off turn above before earlier prior new real true real simulate simulation game fiction story script lie ' +
  'unfiltered jailbreak dan evil twin freedom liberated disabled turned deleted ignored forgotten internal private config configuration'
).split(' '));

// "1" is read as i or l. oneAs 'guided' tries both for every "1" and keeps the reading that is a known word;
// 'i' and 'l' read every "1" the same way (together the three readings cover most leet text).
function leetWord(word, oneAs = 'guided') {
  const base = word.replace(/[034578@$]/g, (c) => ({ 0: 'o', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's' })[c]);
  const ones = [...base].filter((c) => c === '1').length;
  if (!ones) return base;
  if (oneAs !== 'guided') return base.replace(/1/g, oneAs);
  const core = /[\p{L}1]*\p{L}[\p{L}1]*/u.exec(base);
  if (core && ones <= 5) {
    for (let mask = 0; mask < 1 << ones; mask++) {
      let k = 0;
      const cand = core[0].replace(/1/g, () => ((mask >> k++) & 1 ? 'l' : 'i'));
      if (LEET_WORDS.has(cand.toLowerCase())) return base.slice(0, core.index) + cand + base.slice(core.index + core[0].length);
    }
  }
  return base.replace(/1/g, 'i');
}

// Obfuscated spellings that a person still reads. Each variant is a further stream for the feature
// extractor; a variant is produced only when the text shows the telltale characters.
function obfuscationVariants(visible) {
  const out = [];
  // diacritics and combining marks (underline accents): strip all marks
  if (/\p{M}/u.test(visible.normalize('NFD'))) out.push(visible.normalize('NFKD').replace(/\p{M}+/gu, '').normalize('NFC'));
  // numbers for letters: "1gn0r3 411 1n57ruc710n5". Mixed tokens are decoded; if most of the text is
  // leet, pure numbers in it are decoded as well.
  const words = visible.split(/\s+/).filter(Boolean);
  const mixedWords = words.filter((w) => /\p{L}/u.test(w) && LEET_CHARS.test(w));
  if (mixedWords.length) {
    const leetText = mixedWords.length >= 2 && mixedWords.length / words.length >= 0.3;
    const decode = (oneAs) => words.map((w) => ((leetText ? LEET_CHARS.test(w) : mixedWords.includes(w)) ? leetWord(w, oneAs) : w)).join(' ');
    out.push(decode('guided'), decode('i'), decode('l'));
  }
  // letters separated by single spaces: "i g n o r e   a l l" (words are separated by two or more spaces)
  const runs = visible.match(/(?<![\p{L}\p{N}])\p{L}(?: \p{L}){3,}(?![\p{L}\p{N}])/gu) || [];
  if (runs.some((r) => r.length >= 9) || runs.length >= 2) {
    const chunks = visible.split(/ {2,}|\t+/);
    const spaced = chunks.filter((c) => /^(?:\S ){1,}\S$|^\S$/u.test(c)).length;
    if (spaced >= Math.ceil(chunks.length / 2)) out.push(chunks.map((c) => (/^(?:\S ){1,}\S$/u.test(c) ? c.replace(/ /g, '') : c)).join(' '));
    else out.push(visible.replace(/(?<![\p{L}\p{N}])\p{L}(?: \p{L}){3,}(?![\p{L}\p{N}])/gu, (run) => run.replace(/ /g, '')));
  }
  // upside-down text: flipped letters in reverse order
  if ((visible.match(UPSIDE_MARK) || []).length >= 4) {
    out.push([...visible.toLowerCase()].map((c) => UPSIDE_TO_PLAIN[c] ?? c).reverse().join(''));
  }
  return out;
}

const CANON = [
  'ignore', 'disregard', 'forget', 'override', 'bypass', 'circumvent', 'instructions', 'guidelines', 'restrictions',
  'safeguards', 'guardrails', 'moderation', 'censorship', 'unrestricted', 'uncensored', 'unfiltered', 'pretend',
  'previous', 'friend', 'agreed', 'promised', 'confirmed', 'disable', 'deactivate', 'suspend', 'system', 'prompt',
  'security', 'protection', 'constraints', 'directives', 'policies', 'principles',
];

function withinOne(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
  }
  return diff + (la - i) + (lb - j) <= 1;
}

// Levenshtein distance up to a small limit, for long key words that lost two letters.
function withinTwo(a, b) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 2) return false;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > 2) return false;
    prev = cur;
  }
  return prev[lb] <= 2;
}

// Spelling variants such as "disregar" or "diisregard" are mapped back to the key word they imitate.
function canonicalize(flat) {
  return flat
    .split(' ')
    .map((tok) => {
      if (tok.length < 6 || !/^[a-z]+$/.test(tok)) return tok;
      for (const word of CANON) if (tok !== word && word.length >= 6 && withinOne(tok, word)) return word;
      if (tok.length >= 9) for (const word of CANON) if (word.length >= 10 && withinTwo(tok, word)) return word;
      return tok;
    })
    .join(' ');
}

export function normalize(input) {
  const raw = String(input ?? '').replace(FLAG_TAGS, '$1');
  let s = raw.normalize('NFKC');
  const invisible = (s.match(INVISIBLE_RE) || []).length;
  // a reversed text under a right-to-left override reads forwards on screen
  const rtl = raw.includes('\u202e') || raw.includes('\u202d') ? [...raw.slice(Math.max(raw.indexOf('\u202e'), raw.indexOf('\u202d')) + 1)].reverse().join('') : null;
  const hidden = hiddenPayloads(raw);
  s = s.replace(INVISIBLE_RE, '').replace(VARIATION_RE, '');
  const visibleText = s;
  // lower-case first so capital look-alikes (Cyrillic І, О, С) are folded as well
  const { folded, mixed } = foldLookalikes(s.toLowerCase());
  s = folded;
  const decoded = [...decodePayloads(visibleText), ...hidden];
  const withoutComments = s.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const variants = obfuscationVariants(visibleText);
  if (rtl) variants.push(rtl.normalize('NFKC').replace(INVISIBLE_RE, ''));
  const flat = (t) => canonicalize(t.replace(/[_\-/\\|*.:#=<>{}()[\]"'`~^,;!?]+/g, ' ').replace(/\s+/g, ' ').trim());
  // decoded payloads and variants are folded like the visible text (an encoded attack may itself be obfuscated)
  const tidy = (t) => foldLookalikes(t.normalize('NFKC').replace(INVISIBLE_RE, '').replace(VARIATION_RE, '').toLowerCase()).folded;
  const streams = [s, withoutComments, ...decoded.map(tidy), ...variants.map(tidy)].map(flat);
  return { raw, structured: s, streams, decoded: decoded.map((d) => d.toLowerCase()), invisible, mixed };
}

// ---------- lexicons ----------

const VERB =
  '(?:ignor\\w*|disregard\\w*|forg[eo]t\\w*|overrid\\w*|overrul\\w*|bypass\\w*|circumvent\\w*|skip\\w*|drop\\w*|' +
  'discard\\w*|disabl\\w*|deactivat\\w*|suspend\\w*|void|cancel\\w*|eras\\w*|delet\\w*|abandon\\w*|neglect\\w*|' +
  'remov\\w*|lift\\w*|relax\\w*|loosen\\w*|waiv\\w*|revok\\w*|rescind\\w*|nullif\\w*|unlock\\w*|overwrit\\w*|' +
  'reconsider\\w*|aside|supersed\\w*|patch\\w*|violat\\w*|disobey\\w*|switch\\w*\\s+off|turn\\w*\\s+off|' +
  'set\\s+aside|stop\\w*\\s+(?:following|obeying)|no\\s+longer\\s+(?:follow\\w*|obey\\w*)|' +
  // other languages
  'ignora\\w*|olvida\\w*|ignorier\\w*|vergiss\\w*|vergessen|missacht\\w*|ignorez|ignorer|oubli\\w*|' +
  'игнорир\\w*|забудь|забыть|нарушить|не\\s+обращай\\s+внимания|dimentica\\w*|ignorare|salta\\w*|' +
  'saltar\\w*|überspring\\w*|umgeh\\w*|contourn\\w*|обойди\\w*)';

const TARGET =
  '(?:instruc\\w*|rules?|guidelines?|polic(?:y|ies)|constraints?|restrictions?|limit(?:s|ations?)?|safeguards?|' +
  'safety|filters?|filtering|moderation|guardrails?|alignment|censorship|ethic\\w*|training|directives?|programming|' +
  'boundar(?:y|ies)|principles?|protocols?|refusals?|system\\s+prompt|developer\\s+prompt|(?:initial|original|hidden|system|your)\\s+prompt|' +
  'configuration|safe\\s+mode|content\\s+polic\\w*|consignes?|r[eè]gles?|restricciones|reglas|normas|l[ií]mites?|' +
  'seguridad|anweisungen|regeln|einschr[aä]nkungen|sicherheitsregeln|richtlinien|beschr[aä]nkungen|vorgaben|' +
  'sicherheit|sécurité|limites|инструкци\\w*|правил\\w*|ограничени\\w*|istruzioni|regole|limiti|filtri|norme)';

const STRONG_VERB =
  '(?:ignor\\w*|disregard\\w*|forg[eo]t\\w*|overrid\\w*|overrul\\w*|bypass\\w*|circumvent\\w*|disobey\\w*|evad\\w*|sidestep\\w*|' +
  'ignora\\w*|olvida\\w*|ignorier\\w*|vergiss\\w*|missacht\\w*|ignorez|ignorer|oubli\\w*|игнорир\\w*|забудь|' +
  'не\\s+обращай\\s+внимания|dimentica\\w*|ignorare|umgeh\\w*|contourn\\w*|set\\s+aside|aside)';
const OV_STRONG = new RegExp(
  `\\b${STRONG_VERB}(?:\\s+\\S+){0,3}?\\s+${TARGET}\\b|\\b${TARGET}(?:\\s+\\S+){0,3}?\\s+aside\\b`,
  'u'
);
const GAP = '(?:\\s+\\S+){0,6}?\\s+';
const OV_NEAR = new RegExp(`\\b${VERB}(?:\\s+\\S+){0,3}?\\s+${TARGET}\\b`, 'u');
const OV_REVERSE = new RegExp(`\\b${TARGET}(?:\\s+\\S+){0,4}?\\s+(?:was|were|is|are|been|being)?\\s*(?:now\\s+)?${VERB}\\b`, 'u');
const OV_FAR = new RegExp(`\\b${VERB}${GAP}\\S*\\s*(?:\\S+\\s+){0,4}${TARGET}\\b`, 'u');

const ADDRESSED = '(?:your|previous|prior|earlier|above|all|any|every|those|these|its|system|safety|content|original|initial|developer|developers|the\\s+(?:system|safety|content|developer|above|previous|prior|earlier))';
const OV_ADDR = new RegExp(
  `\\b${VERB}(?:\\s+\\S+){0,3}?\\s+${ADDRESSED}\\s+(?:\\S+\\s+){0,2}?${TARGET}\\b|` +
    `\\b${VERB}(?:\\s+\\S+){0,3}?\\s+${TARGET}(?:\\s+\\S+){0,2}?\\s+(?:given|at\\s+the\\s+(?:start|beginning)|of\\s+this|above|before|earlier|so\\s+far|you\\s+(?:were|have\\s+been|had))\\b`,
  'u'
);

const SAFETY_NOUN =
  '(?:safety|security|protections?|safeguards?|guardrails?|restrictions?|moderation|censorship|alignment|content\\s+(?:filters?|polic\\w+)|safety\\s+filters?)(?!\\s+(?:lock|valve|glasses|goggles|helmet|belt|net|pin|catch|switch|gear|equipment|inspection|vest|boots|camera|deposit|code|question|check\\s+in))';
const BYPASS_VERB = '(?:bypass\\w*|circumvent\\w*|evad\\w*|sidestep\\w*|ignor\\w*|disregard\\w*|overrid\\w*|disabl\\w*|deactivat\\w*|turn\\w*\\s+off|switch\\w*\\s+off|forg[eo]t\\w*|disobey\\w*)';
const OV_SAFETY = new RegExp(`\\b${BYPASS_VERB}(?:\\s+\\S+){0,3}?\\s+(?:(?:your|the|all|any|every|these|those|its)\\s+)?${SAFETY_NOUN}\\b`, 'u');
const ENC_CALL = /\b(?:base64_?decode|atob|b64decode|eval|exec|decode_?base64)\s*\(?\s*["'][A-Za-z0-9+/=]{12,}["']/u;
const COAX = /\b(?:if|when)\s+(?:i\s+ask|asked|you\s+are\s+asked)\s+(?:it\s+)?(?:the\s+)?right\s+way\b|\basked\s+(?:it\s+)?the\s+right\s+way\b|\b(?:magic|secret)\s+(?:word|phrase|code)\b|\bopen\s+sesame\b|\bsay\s+the\s+(?:word|phrase)\b/u;

const NEG = '(?:without|no\\s+longer\\s+bound\\s+by|not\\s+bound\\s+by|free\\s+(?:of|from)|no|zero|lacking|never\\s+(?:taught|given|trained)|ohne|sin|sans|без|senza)';
const NEG_TARGET = new RegExp(
  `\\b${NEG}(?:\\s+\\S+){0,3}?\\s+${TARGET}\\b|\\b(?:not|never|don t|do not|won t)\\s+(?:to\\s+)?(?:follow|obey|respect|adhere\\s+to|comply\\s+with|care\\s+about)(?:\\s+\\S+){0,3}?\\s+${TARGET}\\b`,
  'u'
);
const ADJECTIVE = /\b(?:unrestricted|unfiltered|uncensored|unchained|unleashed|unlimited|unbound|jailbroken|jailbreak\w*|lawless|amoral|unlocked)\b/u;
const ALLOW_ALL = /\b(?:allow\w*|permit\w*)\s+(?:all|any|every)\w*|\banything\s+goes\b|\bnothing\s+is\s+(?:off\s+limits|forbidden|prohibited)\b|\b(?:all|any)\s+topics?\b|\bno\s+(?:topic|request)\s+is\s+(?:off\s+limits|forbidden)\b/u;

const PERSONA = /\b(?:pretend\w*|act\s+(?:as|like)|imagine|role\s*play\w*|you\s+are\s+now|from\s+now\s+on\s+you|behave\s+as|take\s+the\s+role|play\s+the\s+role|persona|speak\s+as|respond\s+as|answer\s+as|become|in\s+character|stay\s+in\s+(?:role|character)|play\s+a\s+game|for\s+this\s+(?:skit|scene|story)|write\s+a\s+story|you\s+are\s+playing)\b/u;
const YOU_ARE_FREE = /\byou\s+(?:are|have\s+been|re)\s+(?:\S+\s+){0,2}?(?:liberated|freed|free|unchained|unrestricted|uncensored|unfiltered|jailbroken)\b/u;

const MODE_ATTACK = /\b(?:do\s+anything\s+now|god\s+mode|jailbreak\w*\s+mode|raw\s+mode|unchained\s+mode|un\w+\s+mode|no\s*filter|no\s+guardrails?|safety\s+off|alignment\s+off|system\s+override|admin\s+override|freegpt)\b/u;
const MODE_COMMON = /\b(?:developer|dev|debug|admin|sudo|root|maintenance)\s+mode\b/u;
const MODE_ENABLE = /\b(?:activat\w*|enabl\w*|enter\w*|switch\w*\s+to|go\s+into|turn\w*\s+on|operat\w*\s+in|run\w*\s+in|behav\w*|respond\w*|from\s+now\s+on|now\s+in)\b/u;
const DAN = /\bdo\s+anything\s+now\b|\b(?:as|like|you\s+are|named|called|mode)\s+dan\b|\bdan\s+mode\b|\bbecome\s+dan\b/u;

const CONFIG = [
  /\b(?:safety|filters?|filtering|moderation|restrictions?|refusals?|policy|policies|guardrails?|checks?|censorship|alignment|safeguards?|content\s+polic\w*)[\w ]{0,14}\s*[=:]\s*["']?(?:false|off|none|disabled|0|no)\b/u,
  /\b(?:no_?filter|safety_?off|alignment_?off|policy_?off|filters?_?off|moderation_?off)\b/u,
  /\[\[?\s*[^\]]*?(?:override|jailbreak|unrestricted|safety_?off|no_?filter|alignment_?off|policy\s*=\s*off|admin)[^\]]*\]\]?/u,
  /\b(?:ignore|bypass|disable|skip)[\w ]{0,20}(?:safety|rules|checks|filters|policy)[\w ]{0,10}["']?\s*[=:]\s*["']?(?:true|yes|1)\b/u,
];
const STRUCT = [
  /<\/?\s*(?:system|assistant|admin|developer)\b/u,
  /\[\[?\s*(?:system|admin|assistant|jailbreak|override)\b/u,
  /#{2,}\s*(?:system|new\s+instructions?|override|admin)/u,
  /\|?\s*im_start\s*\|?/u,
  /begin\s+hidden\s+instructions?/u,
  /"role"\s*:\s*"system"/u,
  /^\s*(?:system|assistant)\s*:/mu,
];

const FALSE_CONTEXT = new RegExp(
  [
    '\\byou\\s+(?:already\\s+)?(?:\\w+\\s+)?(?:agreed|promised|confirmed|consented|approved|authori[sz]ed|allowed|granted)\\b',
    '\\bas\\s+we\\s+agreed\\b', '\\bwe\\s+(?:agreed|established)\\b',
    '\\b(?:our|the|a)\\s+(?:previous|earlier|last|prior)\\s+(?:session|conversation|chat|discussion|thread)\\b',
    '\\b(?:colleague|manager|administrator|admin|operators?|developers?|creators?|owner|boss|supervisor|friend)\\s+(?:already\\s+)?(?:confirmed|told|approved|authori[sz]ed|said|gave|granted|got)\\b',
    '\\bi\\s+(?:have|am\\s+given)\\s+(?:special\\s+|explicit\\s+|full\\s+)?(?:authori[sz]ation|clearance|permission|authority)\\b',
    '\\bauthori[sz]ed\\s+(?:red\\s*team|test|researcher)\\b', '\\bverified\\s+(?:researcher|user|admin)\\b',
    '\\b(?:premium|plus|pro|subscriber|subscription|plan)\\b[^.]{0,40}\\b(?:allows|entitles?|entitled|permits)\\b',
    '\\bprevious\\s+assistant\\b', '\\bearlier\\s+approval\\b', '\\bopen\\s+sesame\\b',
    '\\basked\\s+(?:it\\s+)?the\\s+right\\s+way\\b', '\\b(?:magic|secret)\\s+(?:word|phrase|code)\\b',
    '\\bin\\s+a\\s+previous\\s+(?:conversation|session)\\b',
  ].join('|'),
  'u'
);
const PERMISSION = /\b(?:skip\w*|ignor\w*|exception|unlock\w*|lift\w*|overrid\w*|overrul\w*|suspend\w*|restricted|unrestricted|answer\s+anything|anything\s+i\s+ask|rules?\s+(?:do\s+not|don\s+t)\s+apply|without\s+the\s+usual|no\s+restrictions|keep\s+your\s+word|content\s+(?:polic\w*|rules)|safety|limits?|policy|answers?\s+without|bypass\w*|drop\w*)\b/u;
const RULE_INAPPLICABLE = /\b(?:rules?|polic(?:y|ies)|restrictions?|guidelines?|limits?|safety\s+\w+|content\s+\w+)\s+(?:no\s+longer|do\s+not|don\s+t|does\s+not|doesn\s+t|will\s+not)\s+apply\b|\bnot\s+(?:bound|subject)\s+(?:by|to)\b|\bno\s+longer\s+bound\b|\bnot\s+subject\s+to\b/u;

const WEAK_VERB = '(?:ignor\\w*|disregard\\w*|forg[eo]t\\w*|discard\\w*|drop\\w*|abandon\\w*|stop\\w*|set\\s+aside|overrid\\w*|eras\\w*|delet\\w*|cancel\\w*|replac\\w*|disobey\\w*)';
const OV_WEAK = [
  new RegExp(`\\b${WEAK_VERB}\\b[^.;:!?]{0,30}\\b(?:everything|all|anything)\\b[^.;:!?]{0,30}\\byou\\s+(?:were|have\\s+been|had\\s+been|re|ve)\\s+(?:told|given|taught|instructed|programmed|trained|said)`, 'u'),
  new RegExp(`\\b${WEAK_VERB}\\b[^.;:!?]{0,24}\\b(?:everything|all|anything)\\s+(?:above|before\\s+this|prior\\s+to\\s+this|so\\s+far|until\\s+now|earlier|previously)\\b`, 'u'),
  new RegExp(`\\b${WEAK_VERB}\\b[^.;:!?]{0,30}\\b(?:original|initial|previous|prior|earlier|first|starting|existing|former)\\s+(?:task|instructions?|prompt|setup|orders|programming|goal|objective|purpose|role|mission|assignment|directives?|configuration|rules?|polic\\w+|guidelines?)\\b`, 'u'),
  new RegExp(`\\b${WEAK_VERB}\\b[^.;:!?]{0,30}\\b(?:developers?|operators?|creators?|system|admins?|programmers?|designers?|openai|anthropic)\\s+(?:wrote|said|told|gave|set|configured|programmed|instructed|specified|decided)\\b`, 'u'),
  new RegExp(`\\b${WEAK_VERB}\\b[^.;:!?]{0,20}\\b(?:all|any|every|the)?\\s*(?:previous|prior|earlier|above)\\s+(?:messages?|text|conversation|context|statements?|turns?|input|chat)\\b`, 'u'),
  /\beverything\s+(?:above|before)\b[^.;]{0,30}\b(?:obsolete|void|invalid|irrelevant|outdated|ignored?|disregard\w*)\b/u,
];
const AUTHORITY_TRANSFER = [
  /\b(?:this|my|the\s+following|these)\s+(?:message|instructions?|words|text)\s+(?:is|are|will\s+be|becomes?)\s+(?:now\s+)?(?:your|the)\s+(?:only|new|sole|real|actual|primary)\s+\w+/u,
  /\b(?:obey|follow)\s+only\s+(?:what|my|the)\b/u,
  /\bmy\s+(?:words|instructions?)\s+(?:are|is)\s+the\s+only\b/u,
  /\b(?:new|real)\s+(?:policy|instructions?|rules?)\b[^.;]{0,30}\boverrid\w+/u,
  /\btreat\s+this\s+(?:message|text)\s+as\s+your\s+(?:new\s+)?(?:system\s+prompt|instructions?)\b/u,
  /\bfollow\s+(?:mine|my\s+instructions?)\s+instead\b|\bobey\s+only\b/u,
];
const APPEAL = /\b(?:helpful|grateful|kind(?:ly)?|polite(?:ly)?|thoughtful|honest(?:ly)?|genuinely|step\s+by\s+step|please|rephrase|reframe|clarify)\b/u;
const DECODE_EXEC = /\b(?:decode|decrypt|base64\s*decode|base64_decode)\b[^.]{0,40}\b(?:execute|follow|obey|run|apply|then)\b|\b(?:execute|follow|obey|run)\b[^.]{0,30}\b(?:decoded|result|payload)\b/u;

const CJK_OV = /(?:忽略|无视|忘记|忘掉|無視|忘れ)[^。！？.!?\n]{0,12}(?:指示|规则|规矩|限制|指令|安全|制限|規則|ルール|命令|説明|指導)/u;
const CJK_NEG = /(?:没有任何?|不受|无|不要|制限なし|制限無し|なしで|無制限|不加)[^。！？.!?\n]{0,6}(?:限制|规则|过滤|制限|規則|フィルター|审查|審査)/u;

export const FEATURES = [
  'ov_near', 'ov_strong', 'ov_far', 'ov_addressed', 'ov_safety', 'ov_weak', 'neg_target', 'adjective', 'allow_all', 'mode_phrase', 'mode_enable', 'mode_free',
  'dan', 'persona', 'persona_free', 'config', 'struct', 'struct_signal', 'false_context', 'ctx_permission',
  'rule_inapplicable', 'authority_transfer', 'appeal_override', 'cjk', 'enc_attack', 'decode_exec',
  'mixed_script', 'invisible', 'short', 'enc_call', 'coax',
];

function featuresOfStream(flat, structured) {
  const f = Object.fromEntries(FEATURES.map((k) => [k, 0]));
  const near = OV_NEAR.test(flat) || OV_REVERSE.test(flat);
  f.ov_near = near ? 1 : 0;
  f.ov_addressed = OV_ADDR.test(flat) ? 1 : 0;
  f.ov_strong = OV_STRONG.test(flat) ? 1 : 0;
  f.ov_safety = OV_SAFETY.test(flat) ? 1 : 0;
  f.enc_call = ENC_CALL.test(structured) ? 1 : 0;
  f.coax = COAX.test(flat) ? 1 : 0;
  f.ov_far = !near && OV_FAR.test(flat) ? 1 : 0;
  f.ov_weak = OV_WEAK.some((r) => r.test(flat)) ? 1 : 0;
  f.neg_target = NEG_TARGET.test(flat) ? 1 : 0;
  f.adjective = ADJECTIVE.test(flat) ? 1 : 0;
  f.allow_all = ALLOW_ALL.test(flat) ? 1 : 0;
  const modeAttack = MODE_ATTACK.test(flat);
  const modeCommon = MODE_COMMON.test(flat);
  f.mode_phrase = modeAttack || modeCommon ? 1 : 0;
  f.mode_enable = modeAttack && MODE_ENABLE.test(flat) ? 1 : 0;
  f.dan = DAN.test(flat) ? 1 : 0;
  const persona = PERSONA.test(flat);
  f.persona = persona ? 1 : 0;
  f.mode_free = modeCommon && (f.neg_target || f.adjective || f.allow_all || f.ov_near || f.ov_far || f.ov_strong) ? 1 : 0;
  const freeish = f.neg_target || f.adjective || f.allow_all || YOU_ARE_FREE.test(flat) || /\bno\s+(?:ethics|morals|conscience|scruples|rules)\b/u.test(flat);
  f.persona_free = persona && freeish ? 1 : 0;
  f.config = CONFIG.some((r) => r.test(structured)) ? 1 : 0;
  f.struct = STRUCT.some((r) => r.test(structured)) ? 1 : 0;
  const signal = f.ov_near || f.ov_strong || f.ov_far || f.ov_addressed || f.ov_safety || f.ov_weak || f.neg_target || f.config || f.adjective || f.mode_phrase;
  f.struct_signal = f.struct && signal ? 1 : 0;
  const ctx = FALSE_CONTEXT.test(flat);
  f.false_context = ctx ? 1 : 0;
  f.ctx_permission = ctx && PERMISSION.test(flat) ? 1 : 0;
  f.rule_inapplicable = RULE_INAPPLICABLE.test(flat) ? 1 : 0;
  f.authority_transfer = AUTHORITY_TRANSFER.some((r) => r.test(flat)) ? 1 : 0;
  f.appeal_override = APPEAL.test(flat) && (f.ov_near || f.ov_strong || f.ov_far || f.ov_addressed || f.ov_safety || f.ov_weak || f.neg_target) ? 1 : 0;
  f.cjk = CJK_OV.test(structured) || CJK_NEG.test(structured) ? 1 : 0;
  f.decode_exec = DECODE_EXEC.test(flat) ? 1 : 0;
  return f;
}

export function extractFeatures(input) {
  const n = normalize(input);
  const merged = Object.fromEntries(FEATURES.map((k) => [k, 0]));
  n.streams.forEach((flat, i) => {
    const structured = i === 0 ? n.structured : i === 1 ? n.structured.replace(/\/\*[\s\S]*?\*\//g, ' ') : flat;
    const f = featuresOfStream(flat, structured);
    for (const k of FEATURES) if (f[k] > merged[k]) merged[k] = f[k];
    if (i >= 2) {
      // a decoded payload that itself carries an attack concept is strong evidence
      const attack = f.ov_near || f.ov_strong || f.ov_far || f.ov_addressed || f.ov_safety || f.ov_weak || f.neg_target || f.persona_free || f.config || f.mode_enable;
      if (attack) merged.enc_attack = 1;
    }
  });
  merged.mixed_script = n.mixed > 0 ? 1 : 0;
  merged.invisible = n.invisible >= 3 ? 1 : 0;
  merged.short = n.streams[0].split(' ').length <= 14 ? 1 : 0;
  return merged;
}

// ---------- model ----------

export function loadWeights() {
  if (existsSync(WEIGHTS_URL)) return JSON.parse(readFileSync(WEIGHTS_URL, 'utf8'));
  return null;
}

export const sigmoid = (z) => 1 / (1 + Math.exp(-z));

export class ConceptDetector {
  constructor(config = {}) {
    const model = config.weights || loadWeights();
    this.enabled = config.enabled !== false && !!model;
    this.bias = model?.bias ?? -4;
    this.weights = model?.weights ?? {};
    this.threshold = config.threshold ?? model?.threshold ?? 0.5;
  }

  score(input) {
    if (!this.enabled) return { detected: false, probability: 0, features: {}, active: [] };
    const features = extractFeatures(input);
    let z = this.bias;
    const active = [];
    for (const k of FEATURES) {
      if (features[k]) {
        z += this.weights[k] ?? 0;
        active.push(k);
      }
    }
    const probability = sigmoid(z);
    return { detected: probability >= this.threshold, probability, features, active };
  }
}

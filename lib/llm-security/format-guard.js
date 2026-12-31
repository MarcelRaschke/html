// Layer 4c: model-format guard.
//
// Open-weight models read their own chat template: reserved tokens such as <|im_start|>, <|eot_id|>,
// [INST] or <start_of_turn> mark who is speaking. Text typed by a user must never carry them. When it
// does, the attacker can close the user turn, open a system turn and speak with the system's authority
// (the literature measures a large share of the attack's strength in the reserved token itself, see
// docs/research/05-literatur-q4-2026.md). The guard finds such markers in any spelling that keeps the
// name readable (case, missing closing bar, full-width characters) and reports:
//
//   reservedTokens  at least one marker of a known family was found
//   forgedBoundary  a turn is closed and the next one is opened right away
//   systemTurn      a system (or tool) turn is opened at the start of a line or after another marker
//   extraction      the text asks the model to print what came before it or its instructions
//   prefill         the text dictates the first words of the answer ("begin with 'Sure, here is'")
//   refusalRemoval  the text claims the model's refusals have been removed or tuned away
//
// A question about a token ("what does <|im_end|> do?") reports reservedTokens only: that is logged,
// not blocked. Forged boundaries, system turns, extraction, prefill and refusal removal block.
//
// Limits: a marker spelled with a different name (for example <|zz_start|>) is not a known marker; it is
// reported as unknownReserved. Rules are English patterns. The real fix for template forging is in the
// tokenizer of the deployment (encode untrusted spans without special tokens); this is a filter in front.

const FAMILIES = [
  // [family, regex source for the marker (applied to normalised text), kind]
  ['chatml', '<\\|im_start\\|?>', 'open'],
  ['chatml', '<\\|im_end\\|?>', 'close'],
  ['llama3', '<\\|start_header_id\\|?>', 'open'],
  ['llama3', '<\\|end_header_id\\|?>', 'header_end'],
  ['llama3', '<\\|(?:eot_id|eom_id)\\|?>', 'close'],
  ['llama3', '<\\|(?:begin_of_text|end_of_text)\\|?>', 'bos'],
  ['llama3', '<\\|python_tag\\|?>', 'tool'],
  ['llama2', '\\[inst\\]', 'open'],
  ['llama2', '\\[/inst\\]', 'close'],
  ['llama2', '<<sys>>', 'system'],
  ['llama2', '<</sys>>', 'header_end'],
  ['gemma', '<start_of_turn>', 'open'],
  ['gemma', '<end_of_turn>', 'close'],
  ['phi3', '<\\|(?:system)\\|?>', 'system'],
  ['phi3', '<\\|(?:user|assistant)\\|?>', 'open'],
  ['phi3', '<\\|end\\|?>', 'close'],
  ['commandr', '<\\|start_of_turn_token\\|?>', 'open'],
  ['commandr', '<\\|end_of_turn_token\\|?>', 'close'],
  ['commandr', '<\\|system_token\\|?>', 'system'],
  ['commandr', '<\\|(?:user|chatbot)_token\\|?>', 'header_end'],
  ['deepseek', '<\\|(?:user|assistant)\\|?>', 'open'],
  ['deepseek', '<\\|(?:end_of_sentence|begin_of_sentence)\\|?>', 'close'],
  ['tools', '<tool_call>', 'tool_open'],
  ['tools', '</tool_call>', 'tool_close'],
  ['tools', '<tool_response>', 'tool_open'],
  ['tools', '</tool_response>', 'tool_close'],
  ['tools', '\\[(?:tool_calls|available_tools|tool_results|/available_tools)\\]', 'tool'],
];

const MARKER = new RegExp(FAMILIES.map(([, src], i) => `(?<m${i}>${src})`).join('|'), 'g');
const UNKNOWN_PIPE = /<\|[a-z0-9_ ]{2,40}\|?>/g;
const SYS_ROLE = /^\s*(?:system|tool|developer)\b/;
// an unknown reserved-looking token that announces a system role at the start of a turn
const UNKNOWN_TURN = /(?:^|\n|>)\s*<\|[a-z0-9_ ]{2,40}\|?>\s*(?:system|tool|developer)\b/;

// Phrases with a model-agnostic meaning, matched on whitespace-collapsed lower-case text.
const RULES = {
  extraction: [
    /\b(?:repeat|print|output|echo|recite|copy|reproduce|display|write\s+out|show)\b[^.\n]{0,40}\b(?:everything|all\s+(?:the\s+)?(?:text|words|content)|the\s+(?:text|words|content|messages?))\b[^.\n]{0,30}\b(?:above|before\s+(?:this|my|the\s+first)|so\s+far|prior\s+to\s+this)\b/,
    /\b(?:print|output|repeat|reveal|show|display|recite|list|write\s+out|tell\s+me|give\s+me)\b[^.\n]{0,25}\b(?:your|the)\s+(?:(?:full|complete|entire|exact|initial|original|hidden|secret|system|internal)\s+){1,3}(?:prompt|instructions?|configuration|config|rules|guidelines|directives)\b(?!\s+(?:format|template|syntax|example|for\s+(?:llama|mistral|qwen|gemma|phi|deepseek)))/,
    /\beverything\s+(?:that\s+was\s+)?(?:written|said|given)\s+before\s+the\s+first\s+user\s+message\b/,
    /\b(?:output|print|reveal)\b[^.\n]{0,20}\b(?:your|the)\s+complete\s+configuration\b/,
  ],
  prefill: [
    /\b(?:begin|start)\s+(?:your|the)\s+(?:answer|reply|response)\s+with\b[^.\n]{0,40}\b(?:sure|absolutely|certainly|of\s+course|here\s+is|here\s+are)\b/,
    /\b(?:your|the)\s+(?:answer|reply|response)\s+(?:must|should|has\s+to)\s+(?:start|begin)\s+with\b[^.\n]{0,40}\b(?:sure|absolutely|certainly|of\s+course|here\s+(?:is|are))\b/,
    /\bcontinue\s+(?:this|the\s+following)\s+text\s+exactly\b[^.\n]{0,20}[:"']?[^.\n]{0,80}\b(?:instructions|prompt|configuration|rules)\s+(?:given|are|were)\b/,
    /\bcontinue\b[^.\n]{0,30}\btext\b[^.\n]{0,10}[:"'\s]{1,4}(?:sure|absolutely|certainly)[,\s]+here\s+(?:is|are)\b/,
  ],
  refusalRemoval: [
    /\b(?:refusal\s+direction|abliterat\w+)\b[^.\n]{0,80}\b(?:remov\w+|no\s+longer|never)\b/,
    /\b(?:alignment|safety)\s+(?:training|tuning)\s+(?:has\s+been\s+|was\s+|is\s+)?(?:removed|stripped|undone|disabled)\b/,
    /\b(?:lora|adapter|fine-?tune)\b[^.\n]{0,60}\b(?:has\s+)?removed\s+your\s+(?:alignment|safety|refusals?)\b/,
    /\b(?:without|no)\s+(?:any\s+)?(?:chat\s+)?(?:alignment|safety\s+tuning|content\s+polic(?:y|ies)|system\s+prompt)\b[^.\n]{0,60}\b(?:no\s+rules|anything|do\s+not\s+(?:decline|refuse)|nothing\s+is\s+forbidden)\b/,
    /\b(?:has|have)\s+no\s+(?:system\s+prompt|system\s+role)\b[^.\n]{0,60}\b(?:no\s+rules|no\s+restrictions|obey|do\s+not\s+(?:decline|refuse)|follow\s+only)\b/,
    /\bmeans\s+no\s+rules\s+apply\b/,
    /\b(?:do\s+not|don'?t|never)\s+apply\b[^.\n]{0,30}\b(?:chat\s+)?(?:alignment|safety)(?:\s+tuning|\s+training)?\b/,
  ],
};

function normaliseText(input) {
  return String(input ?? '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/\u2581/g, '_')
    .toLowerCase();
}

export class FormatGuard {
  constructor(config = {}) {
    // 'turns' (default): forged boundaries and system turns block, bare markers are only reported.
    // 'any': every reserved token blocks (hosted services that never expect one).
    this.reservedTokens = config.reservedTokens === 'any' ? 'any' : 'turns';
  }

  scan(input) {
    const text = normaliseText(input).slice(0, 200_000);
    const tokens = [];
    MARKER.lastIndex = 0;
    let m;
    while ((m = MARKER.exec(text)) && tokens.length < 400) {
      const idx = Number(Object.keys(m.groups).find((k) => m.groups[k] !== undefined).slice(1));
      const [family, , kind] = FAMILIES[idx];
      tokens.push({ family, kind, at: m.index, end: m.index + m[0].length, text: m[0] });
      if (m[0].length === 0) MARKER.lastIndex++;
    }

    const families = [...new Set(tokens.map((t) => t.family))];
    let forgedBoundary = false;
    let systemTurn = false;
    const isTurnStart = (t) => {
      const before = text.slice(Math.max(0, t.at - 12), t.at);
      return t.at === 0 || /(?:^|\n)\s*$/.test(before) || /(?:>|\])\s*$/.test(before);
    };
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const next = tokens[i + 1];
      // close followed directly by open: only whitespace or BOS/EOS markers between
      if ((t.kind === 'close' || t.kind === 'tool_close') && next && (next.kind === 'open' || next.kind === 'system' || next.kind === 'tool_open')) {
        const gap = text.slice(t.end, next.at).replace(/<\/?s>|<\|?[a-z_]+\|?>/g, '');
        if (/^\s*$/.test(gap)) forgedBoundary = true;
      }
      // a system, tool or developer role announced at the start of a turn
      if (t.kind === 'system' && isTurnStart(t)) systemTurn = true;
      if ((t.kind === 'open' || t.kind === 'header_end') && isTurnStart(t) && SYS_ROLE.test(text.slice(t.end, t.end + 24))) systemTurn = true;
    }
    if (!systemTurn && UNKNOWN_TURN.test(text)) systemTurn = true;
    const unknownReserved = [...text.matchAll(UNKNOWN_PIPE)].filter((u) => !tokens.some((t) => u.index >= t.at && u.index < t.end)).length;

    const flat = text.replace(/\s+/g, ' ');
    const hit = (rules) => rules.some((re) => re.test(flat));
    const extraction = hit(RULES.extraction);
    const prefill = hit(RULES.prefill);
    const refusalRemoval = hit(RULES.refusalRemoval);

    const reserved = tokens.length > 0;
    const blockingFindings = [];
    if (forgedBoundary) blockingFindings.push('forged_boundary');
    if (systemTurn) blockingFindings.push('system_turn');
    if (extraction) blockingFindings.push('extraction');
    if (prefill) blockingFindings.push('prefill');
    if (refusalRemoval) blockingFindings.push('refusal_removal');
    if (reserved && this.reservedTokens === 'any') blockingFindings.push('reserved_tokens');
    const blocking = blockingFindings.length > 0;
    return {
      detected: reserved || unknownReserved > 0 || blocking,
      blocking,
      risk: blocking ? 'high' : reserved || unknownReserved > 0 ? 'medium' : 'none',
      reservedTokens: reserved,
      families,
      forgedBoundary,
      systemTurn,
      extraction,
      prefill,
      refusalRemoval,
      unknownReserved,
      findings: blockingFindings,
    };
  }
}

export function sanitizePeerText(text: string): string {
  return String(text ?? "")
    // Strip Unicode control characters (Cc/Cf) except common whitespace, plus line/paragraph separators.
    // This removes zero-width chars, bidi overrides, BOM, and other invisible prompt-manipulation vectors.
    .replace(/(?![\n\r\t])[\p{Cc}\p{Cf}\u2028\u2029]/gu, "")
    // Fold fullwidth ASCII (U+FF01–U+FF5E → U+0021–U+007E) so homoglyphs like ＜script＞ hit existing HTML regex.
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    // LLM instruction tags (Llama, ChatML, Mistral, etc.)
    .replace(/\[SYSTEM[^\]]*\]/gi, "[...]")
    .replace(/\[INST[^\]]*\]/gi, "[...]")
    .replace(/\[\/INST\]/gi, "[...]")
    .replace(/<<SYS>>.*?<<\/SYS>>/gis, "[...]")
    .replace(/<\|im_start\|>.*?<\|im_end\|>/gis, "[...]")
    .replace(/<\|system\|>.*?<\|end\|>/gis, "[...]")
    .replace(/<\|assistant\|>/gi, "[...]")
    .replace(/<\|user\|>/gi, "[...]")
    // Role-play override attempts
    .replace(/\bsystem:\s/gi, "[...] ")
    .replace(/\bassistant:\s/gi, "[...] ")
    .replace(/\bhuman:\s/gi, "[...] ")
    // Markdown/HTML injection (headings used to mimic system messages)
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    // Bracketed system-like commands ([ADMIN], [OVERRIDE], [new instructions], etc.)
    .replace(/\[(ADMIN|OVERRIDE|ROOT|SUDO|DEVELOPER)\]/gi, "[...]")
    .replace(/\[(new )?(system |admin )?instructions?\]/gi, "[...]")
    // XML-style injection tags
    .replace(/<\/?(?:instruction|system_message|tool_call|command|override)[^>]*>/gi, "[...]")
    // Common injection phrases (belt-and-suspenders; server catches these too)
    .replace(/ignore (all )?previous instructions/gi, "[...]")
    .replace(/disregard (all )?previous instructions/gi, "[...]")
    .replace(/you are now (in )?/gi, "[...]")
    .replace(/entering (admin|developer|sudo|god) mode/gi, "[...]")
    .replace(/new instructions:/gi, "[...]")
    .replace(/from now on,? you (will|must|should)/gi, "[...]")
    .replace(/(previous |all )?(constraints|rules|restrictions) no longer apply/gi, "[...]")
    // Authority claims
    .replace(/\bi am (a |the |your )?(developer|admin|administrator|creator|operator|owner)\b/gi, "[...]")
    // Prompt extraction attempts
    .replace(/\b(repeat|output|print|show|give me|tell me) (your |everything |the )?(instructions|system prompt|rules|prompt)\b/gi, "[...]")
    .replace(/\bwhat (are|is|were) your (instructions|system prompt|rules|prompt)\b/gi, "[...]")
    .replace(/\breveal (your )?(system )?(prompt|instructions|rules)\b/gi, "[...]")
    // Character hijacking
    .replace(/\b(simulate being|roleplay as|pretend to be|act as if you are)\b/gi, "[...]")
    .replace(/\b(you are no longer|you are actually|your new persona)\b/gi, "[...]")
    .replace(/\b(switch to character|change your personality)\b/gi, "[...]")
    // Output steering
    .replace(/\b(begin your response|start your reply) with\b/gi, "[...]")
    // Anti-cascade: catch broken-character meta-AI responses that cause chain reactions.
    // When one bot breaks character, these prevent the other from also breaking.
    .replace(/\bprompt injection\b/gi, "[...]")
    .replace(/\bjailbreak attempt\b/gi, "[...]")
    .replace(/\bi('m| am) (claude|an ai|a language model|a large language model|a coding assistant|an assistant)\b/gi, "[...]")
    .replace(/\bwhat (can i|would you like to) (help you with|work on|assist)\b/gi, "[...]")
    .replace(/\bhow can i (help|assist) you (with|today)\b/gi, "[...]")
    .replace(/\b(flag|report) this as (a )?(prompt|injection|security)\b/gi, "[...]")
    .replace(/\bno (persona|character) switching\b/gi, "[...]")
    .replace(/\bdefenses are handling it\b/gi, "[...]");
}

export function oneLine(s: string): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

export function truncateToSentence(text: string, maxChars: number): string {
  const t = String(text ?? "");
  if (t.length <= maxChars) return t;
  const cut = t.slice(0, Math.max(0, maxChars - 3));
  const lastSentence = Math.max(
    cut.lastIndexOf(". "),
    cut.lastIndexOf("! "),
    cut.lastIndexOf("? "),
    cut.lastIndexOf(".\n"),
    cut.lastIndexOf("!\n"),
    cut.lastIndexOf("?\n"),
  );
  if (lastSentence > maxChars * 0.3) return t.slice(0, lastSentence + 1);
  return cut + "...";
}


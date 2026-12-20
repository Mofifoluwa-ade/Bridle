/**
 * The contracts call a rule a "mandate" in their messages. People see "rule"
 * everywhere, so every contract reason or error shown on screen goes through here.
 */
export function ruleWords(text: string): string;
export function ruleWords(text: string | null | undefined): string | null | undefined;
export function ruleWords(text: string | null | undefined): string | null | undefined {
  if (!text) return text;
  return text
    .replace(/\bMandates\b/g, "Rules")
    .replace(/\bmandates\b/g, "rules")
    .replace(/\bMandate\b/g, "Rule")
    .replace(/\bmandate\b/g, "rule");
}

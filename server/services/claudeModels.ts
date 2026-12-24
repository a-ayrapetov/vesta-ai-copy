/**
 * Claude models the chat tries, in order. A later one is used only when the API
 * says the one before it no longer exists (404).
 *
 * First is the model the app's author chose (claude-haiku-4-5, the low-cost
 * tier); second is the current Haiku, so the day the first is retired chat keeps
 * working instead of silently dropping to rule-based answers, which is what
 * happened with the claude-3-* IDs. Both are listed on
 * https://platform.claude.com/docs/en/models/overview (checked 2026-12-23).
 * Set ANTHROPIC_MODEL to try a different model first.
 */
export const DEFAULT_CLAUDE_MODELS: readonly string[] = [
  "claude-haiku-4-5",
  "claude-haiku-5-5",
];

export function getClaudeModels(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const override = env.ANTHROPIC_MODEL?.trim();
  if (!override) return [...DEFAULT_CLAUDE_MODELS];
  return [override, ...DEFAULT_CLAUDE_MODELS.filter((m) => m !== override)];
}

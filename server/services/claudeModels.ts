/**
 * Claude models the chat tries, in order. A later one is used only when the API
 * says the one before it no longer exists (404).
 *
 * First is the cheapest Claude model: Haiku 5.5, a tenth of the price of Haiku 4.5
 * (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-24).
 * Second is the one the app's author chose. Neither gets a `temperature`: Haiku 5.5
 * refuses the request when it is sent.
 * Set ANTHROPIC_MODEL to try a different model first.
 */
export const DEFAULT_CLAUDE_MODELS: readonly string[] = [
  "claude-haiku-5-5",
  "claude-haiku-4-5",
];

export function getClaudeModels(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const override = env.ANTHROPIC_MODEL?.trim();
  if (!override) return [...DEFAULT_CLAUDE_MODELS];
  return [override, ...DEFAULT_CLAUDE_MODELS.filter((m) => m !== override)];
}

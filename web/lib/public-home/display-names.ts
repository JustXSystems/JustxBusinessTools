/** Prefer Admin → Tools product names when a public-home card is linked to a tool. */
export function overlayPublicHomeToolName(
  toolId: string | undefined | null,
  fallback: string,
  toolNames?: Record<string, string> | null,
): string {
  const id = toolId?.trim();
  if (!id) return fallback;
  const override = toolNames?.[id]?.trim();
  return override || fallback;
}

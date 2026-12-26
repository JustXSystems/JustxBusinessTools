import { partyCodeOrNull } from "@jbt/shared";
import { api } from "@/lib/api";

export type PartyCodeCheck = {
  code: string | null;
  available: boolean;
  owner: { id: string; name: string; code: string } | null;
};

export async function checkPartyCodeAvailable(
  raw: unknown,
  opts: { exceptId?: string | null; name?: string | null } = {},
): Promise<PartyCodeCheck> {
  const code = partyCodeOrNull(raw);
  if (!code) return { code: null, available: true, owner: null };
  const qs = new URLSearchParams({ code });
  if (opts.exceptId) qs.set("exceptId", opts.exceptId);
  if (opts.name?.trim()) qs.set("name", opts.name.trim());
  return api<PartyCodeCheck>(`/parties/code-check?${qs.toString()}`);
}

export function partyCodeTakenMessage(check: PartyCodeCheck): string | null {
  if (check.available || !check.code || !check.owner) return null;
  return `Client / party code ${check.code} is already used by ${check.owner.name}`;
}

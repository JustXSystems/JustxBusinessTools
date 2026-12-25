import type { BosIconName } from "@/components/bos/icons";

/** Pick a BOS glyph from a visible action label so compact icon buttons stay recognizable. */
export function fitIconForLabel(label: string): BosIconName {
  const t = label.trim().toLowerCase();
  if (!t) return "sparkle";
  if (/gstin|unlock|owner\/admin|requires business/.test(t)) return "lock";
  if (/need both/.test(t)) return "layers";
  if (/on-?prem|install kit|self-host/.test(t)) return "server";
  if (/cloud saas|saas/.test(t)) return "cloud";
  if (/hybrid|\bboth\b/.test(t)) return "layers";
  if (/trial|try free|start .*trial/.test(t)) return "clock";
  if (/renew|convert/.test(t)) return "refresh";
  if (/subscribe|checkout|manage$/.test(t) || /^manage\b/.test(t)) return "wallet";
  if (/pdf|download|export/.test(t)) return "download";
  if (/print/.test(t)) return "printer";
  if (/delete|remove|cancel|end trial|dismiss|clear/.test(t)) return "x";
  if (/edit|revise/.test(t)) return "edit";
  if (/open|install/.test(t)) return "login";
  if (/add all|add free|\+ new|^add\b|adding/.test(t)) return "plus";
  if (/mark read|read/.test(t)) return "check";
  if (/cart/.test(t)) return "cart";
  if (/view checkout|billing/.test(t)) return "receipt";
  if (/own all|you own/.test(t)) return "check";
  if (/working|starting|unlocking|removing/.test(t)) return "clock";
  return "sparkle";
}

export function planeIconForOption(id: string, label: string): BosIconName {
  const key = `${id} ${label}`.toLowerCase();
  if (/both|hybrid/.test(key)) return "layers";
  if (/onprem|on-prem|premise/.test(key)) return "server";
  return "cloud";
}

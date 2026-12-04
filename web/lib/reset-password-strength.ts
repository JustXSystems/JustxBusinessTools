/**
 * Client-side password guidance for the on-prem reset flow. The server stays authoritative (it also rejects
 * common and email-like passwords); this only drives the live checklist and strength meter.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordRule = { id: "length" | "edges" | "mix" | "long"; label: string; ok: boolean; required: boolean };

export type PasswordAssessment = {
  /** 0 = empty, 1 = weak ... 4 = excellent. */
  score: 0 | 1 | 2 | 3 | 4;
  label: "" | "Too weak" | "Weak" | "Fair" | "Good" | "Excellent";
  rules: PasswordRule[];
  /** True when every required rule passes. */
  acceptable: boolean;
};

export function assessPassword(password: string): PasswordAssessment {
  const len = password.length;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9\s]/].filter((re) => re.test(password)).length;
  const lengthOk = len >= PASSWORD_MIN_LENGTH && len <= PASSWORD_MAX_LENGTH;
  const edgesOk = len > 0 && password === password.trim();
  const rules: PasswordRule[] = [
    { id: "length", label: `${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters`, ok: lengthOk, required: true },
    { id: "edges", label: "No spaces at the start or end", ok: edgesOk, required: true },
    { id: "mix", label: "Mix of letters, numbers or symbols", ok: classes >= 2, required: false },
    { id: "long", label: "12 or more characters (recommended)", ok: len >= 12, required: false },
  ];
  const acceptable = rules.filter((r) => r.required).every((r) => r.ok);

  if (len === 0) return { score: 0, label: "", rules, acceptable: false };
  if (!acceptable) return { score: 1, label: "Too weak", rules, acceptable };

  let points = 0;
  if (len >= 10) points += 1;
  if (len >= 14) points += 1;
  if (classes >= 2) points += 1;
  if (classes >= 3) points += 1;
  if (new Set(password.toLowerCase()).size < 5) points = Math.min(points, 1);

  const score = (points <= 1 ? 1 : points === 2 ? 2 : points === 3 ? 3 : 4) as 1 | 2 | 3 | 4;
  const label = score === 1 ? "Weak" : score === 2 ? "Fair" : score === 3 ? "Good" : "Excellent";
  return { score, label, rules, acceptable };
}

/** Employee ID used as an organization login identifier, alongside work email. */
export const EMPLOYEE_ID_MAX = 64;

const EMPLOYEE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/;
const WORK_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeWorkEmail(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase();
}

export function normalizeEmployeeId(raw: unknown): string {
  return String(raw ?? "").trim();
}

export function isValidEmployeeId(raw: unknown): boolean {
  return EMPLOYEE_ID_RE.test(normalizeEmployeeId(raw));
}

export function isValidWorkEmail(raw: unknown): boolean {
  return WORK_EMAIL_RE.test(normalizeWorkEmail(raw));
}

export function looksLikeEmail(raw: unknown): boolean {
  return String(raw ?? "").includes("@");
}

export type LoginIdentifier = {
  raw: string;
  email: string | null;
  employeeId: string | null;
};

/** Split a sign-in value: work email when it contains @, otherwise Employee ID. */
export function parseLoginIdentifier(raw: unknown): LoginIdentifier {
  const value = String(raw ?? "").trim();
  if (!value) return { raw: "", email: null, employeeId: null };
  if (looksLikeEmail(value)) {
    return { raw: value, email: value.toLowerCase(), employeeId: null };
  }
  return { raw: value, email: null, employeeId: value };
}

export function requireEmployeeId(
  raw: unknown,
): { ok: true; employeeId: string } | { ok: false; error: string } {
  const employeeId = normalizeEmployeeId(raw);
  if (!employeeId) return { ok: false, error: "Employee ID is required" };
  if (!isValidEmployeeId(employeeId)) {
    return {
      ok: false,
      error: "Enter a valid Employee ID (letters, numbers, dot, hyphen, or underscore)",
    };
  }
  return { ok: true, employeeId };
}

export function requireWorkEmail(
  raw: unknown,
): { ok: true; email: string } | { ok: false; error: string } {
  const email = normalizeWorkEmail(raw);
  if (!email) return { ok: false, error: "Work email is required" };
  if (!isValidWorkEmail(email)) return { ok: false, error: "Enter a valid work email" };
  return { ok: true, email };
}

export function loginLookupParams(raw: unknown): { email: string; employeeId: string } {
  const parsed = parseLoginIdentifier(raw);
  return {
    email: parsed.email ?? "",
    employeeId: parsed.employeeId ?? "",
  };
}

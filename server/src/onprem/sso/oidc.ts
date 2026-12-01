import crypto from "node:crypto";
import type { OidcProviderConfig, SsoAuthenticatedProfile } from "./types.js";

export type OidcDiscoveryDoc = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
};

export type JwkKey = {
  kty: string;
  kid?: string;
  alg?: string;
  use?: string;
  [k: string]: unknown;
};

const discoveryCache = new Map<string, { doc: OidcDiscoveryDoc; expiresAt: number }>();
const jwksCache = new Map<string, { keys: JwkKey[]; expiresAt: number }>();

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  return { codeVerifier, codeChallenge };
}

export async function discoverOidc(
  config: OidcProviderConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<OidcDiscoveryDoc> {
  if (config.authorizationEndpoint && config.tokenEndpoint && config.jwksUri) {
    return {
      issuer: config.issuerUrl.replace(/\/+$/, ""),
      authorization_endpoint: config.authorizationEndpoint,
      token_endpoint: config.tokenEndpoint,
      jwks_uri: config.jwksUri,
      userinfo_endpoint: config.userinfoEndpoint,
    };
  }
  const base = config.issuerUrl.replace(/\/+$/, "");
  const cached = discoveryCache.get(base);
  if (cached && cached.expiresAt > Date.now()) return cached.doc;

  const url = `${base}/.well-known/openid-configuration`;
  const res = await fetchImpl(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed (${res.status}) at ${url}`);
  }
  const doc = (await res.json()) as Partial<OidcDiscoveryDoc>;
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) {
    throw new Error("OIDC discovery document is missing required endpoints");
  }
  const resolved: OidcDiscoveryDoc = {
    issuer: doc.issuer || base,
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    jwks_uri: doc.jwks_uri,
    userinfo_endpoint: doc.userinfo_endpoint,
  };
  discoveryCache.set(base, { doc: resolved, expiresAt: Date.now() + 10 * 60_000 });
  return resolved;
}

export async function fetchJwks(
  jwksUri: string,
  fetchImpl: typeof fetch = fetch,
  forceRefresh = false,
): Promise<JwkKey[]> {
  if (!forceRefresh) {
    const cached = jwksCache.get(jwksUri);
    if (cached && cached.expiresAt > Date.now()) return cached.keys;
  }
  const res = await fetchImpl(jwksUri, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`Failed to fetch JWKS (${res.status}) from ${jwksUri}`);
  }
  const body = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(jwksUri, { keys, expiresAt: Date.now() + 10 * 60_000 });
  return keys;
}

export function buildOidcAuthorizeUrl(params: {
  discovery: OidcDiscoveryDoc;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  scopes?: string;
}): string {
  const url = new URL(params.discovery.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("scope", params.scopes?.trim() || "openid profile email");
  url.searchParams.set("state", params.state);
  url.searchParams.set("nonce", params.nonce);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

function verifyJwtSignatureWithJwk(
  alg: string,
  signingInput: string,
  signatureB64Url: string,
  jwk: JwkKey,
): boolean {
  const sigBuf = Buffer.from(signatureB64Url, "base64url");
  const dataBuf = Buffer.from(signingInput, "utf8");
  const publicKey = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: "jwk" });

  if (alg === "EdDSA") {
    return crypto.verify(null, dataBuf, publicKey, sigBuf);
  }
  const hashAlg =
    alg === "RS256" || alg === "ES256"
      ? "sha256"
      : alg === "RS384" || alg === "ES384"
        ? "sha384"
        : alg === "RS512" || alg === "ES512"
          ? "sha512"
          : null;
  if (!hashAlg) return false;

  if (alg.startsWith("ES")) {
    return crypto.verify(hashAlg, dataBuf, { key: publicKey, dsaEncoding: "ieee-p1363" }, sigBuf);
  }
  return crypto.verify(hashAlg, dataBuf, publicKey, sigBuf);
}

/**
 * Cryptographically verify an OIDC ID Token JWT against the IdP's JWKS,
 * checking signature, `iss`, `aud`, `exp`, `nbf`, and `nonce`.
 */
export async function verifyOidcIdToken(params: {
  idToken: string;
  jwksUri: string;
  expectedIssuer: string;
  expectedAudience: string;
  expectedNonce: string;
  nowSec?: number;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown>> {
  const parts = params.idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed OIDC ID token");
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
    alg?: string;
    kid?: string;
  };
  const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Record<string, unknown>;

  if (!header.alg || header.alg === "none" || header.alg.startsWith("HS")) {
    throw new Error(`Unsupported or insecure OIDC ID token algorithm: ${header.alg ?? "missing"}`);
  }

  let keys = await fetchJwks(params.jwksUri, params.fetchImpl);
  let candidates = header.kid ? keys.filter((k) => k.kid === header.kid) : keys;
  if (candidates.length === 0 && header.kid) {
    // Key may have rotated — force-refresh JWKS once
    keys = await fetchJwks(params.jwksUri, params.fetchImpl, true);
    candidates = keys.filter((k) => k.kid === header.kid);
  }
  if (candidates.length === 0) {
    throw new Error(`No matching JWKS signing key found (kid=${header.kid ?? "none"})`);
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const sigOk = candidates.some((jwk) => {
    try {
      return verifyJwtSignatureWithJwk(header.alg!, signingInput, sigB64, jwk);
    } catch {
      return false;
    }
  });
  if (!sigOk) {
    throw new Error("OIDC ID token cryptographic signature verification failed");
  }

  const normIss = (s: unknown) => String(s ?? "").replace(/\/+$/, "");
  if (normIss(claims.iss) !== normIss(params.expectedIssuer)) {
    throw new Error(`OIDC issuer mismatch: expected ${params.expectedIssuer}, got ${String(claims.iss ?? "")}`);
  }

  const aud = claims.aud;
  const audValid = Array.isArray(aud)
    ? aud.map(String).includes(params.expectedAudience)
    : String(aud ?? "") === params.expectedAudience;
  if (!audValid) {
    throw new Error("OIDC ID token audience mismatch");
  }

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const skew = 300;
  const exp = Number(claims.exp ?? 0);
  if (!Number.isFinite(exp) || nowSec > exp + skew) {
    throw new Error("OIDC ID token has expired");
  }
  if (claims.nbf !== undefined && nowSec < Number(claims.nbf) - skew) {
    throw new Error("OIDC ID token is not valid yet");
  }
  if (String(claims.nonce ?? "") !== params.expectedNonce) {
    throw new Error("OIDC ID token nonce mismatch");
  }

  return claims;
}

function extractStringArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === "string") {
    return val
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Exchange authorization code with PKCE `code_verifier`, verify ID token via JWKS,
 * and normalize user identity + group claims.
 */
export async function completeOidcCallback(params: {
  config: OidcProviderConfig;
  clientSecret?: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  expectedNonce: string;
  fetchImpl?: typeof fetch;
}): Promise<SsoAuthenticatedProfile> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const discovery = await discoverOidc(params.config, fetchImpl);

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.config.clientId,
    code_verifier: params.codeVerifier,
  });
  if (params.clientSecret) {
    form.set("client_secret", params.clientSecret);
  }

  const tokenRes = await fetchImpl(discovery.token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form.toString(),
  });
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    id_token?: string;
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.id_token) {
    throw new Error(tokenJson.error_description || tokenJson.error || `OIDC token exchange failed (${tokenRes.status})`);
  }

  const claims = await verifyOidcIdToken({
    idToken: tokenJson.id_token,
    jwksUri: discovery.jwks_uri,
    expectedIssuer: discovery.issuer,
    expectedAudience: params.config.clientId,
    expectedNonce: params.expectedNonce,
    fetchImpl,
  });

  const emailClaimKey = params.config.emailClaim?.trim() || "email";
  const nameClaimKey = params.config.nameClaim?.trim() || "name";
  const groupsClaimKey = params.config.groupsClaim?.trim() || "groups";

  let mergedClaims: Record<string, unknown> = { ...claims };

  // Optionally enrich from userinfo endpoint if email or groups are absent in ID token
  if (
    tokenJson.access_token &&
    discovery.userinfo_endpoint &&
    (!mergedClaims[emailClaimKey] || !mergedClaims[groupsClaimKey])
  ) {
    try {
      const uiRes = await fetchImpl(discovery.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tokenJson.access_token}`, Accept: "application/json" },
      });
      if (uiRes.ok) {
        const ui = (await uiRes.json()) as Record<string, unknown>;
        mergedClaims = { ...ui, ...mergedClaims };
        if (!mergedClaims[groupsClaimKey] && ui[groupsClaimKey]) {
          mergedClaims[groupsClaimKey] = ui[groupsClaimKey];
        }
      }
    } catch {
      /* userinfo enrichment is best-effort */
    }
  }

  const subject = String(mergedClaims.sub ?? "").trim();
  const email = String(mergedClaims[emailClaimKey] ?? mergedClaims.preferred_username ?? mergedClaims.upn ?? "")
    .trim()
    .toLowerCase();
  if (!subject || !email || !email.includes("@")) {
    throw new Error("OIDC IdP did not return a valid subject and email claim");
  }

  const name = mergedClaims[nameClaimKey] ? String(mergedClaims[nameClaimKey]).trim() : null;
  const groups = Array.from(
    new Set([
      ...extractStringArray(mergedClaims[groupsClaimKey]),
      ...extractStringArray(mergedClaims.roles),
    ]),
  );

  return {
    subject,
    email,
    name,
    groups,
    rawClaims: mergedClaims,
  };
}

export async function testOidcConnection(
  config: OidcProviderConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; issuer: string; jwksKeyCount: number } | { ok: false; error: string }> {
  try {
    const doc = await discoverOidc(config, fetchImpl);
    const keys = await fetchJwks(doc.jwks_uri, fetchImpl, true);
    if (keys.length === 0) {
      return { ok: false, error: "OIDC JWKS endpoint returned zero signing keys" };
    }
    return { ok: true, issuer: doc.issuer, jwksKeyCount: keys.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "OIDC discovery failed" };
  }
}

export function clearOidcCachesForTests(): void {
  discoveryCache.clear();
  jwksCache.clear();
}

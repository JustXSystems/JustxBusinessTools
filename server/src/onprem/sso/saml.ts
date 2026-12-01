import crypto from "node:crypto";
import { deflateRawSync } from "node:zlib";
import type { SamlProviderConfig, SsoAuthenticatedProfile } from "./types.js";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function normalizeCertPem(cert: string): string {
  const trimmed = cert.trim();
  if (trimmed.includes("BEGIN CERTIFICATE")) return trimmed;
  const clean = trimmed.replace(/\s+/g, "");
  const lines = clean.match(/.{1,64}/g)?.join("\n") ?? clean;
  return `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----`;
}

/** Generate SAML 2.0 Service Provider Metadata XML for import into Entra ID / Okta / ADFS / Keycloak. */
export function buildSamlSpMetadataXml(params: { spEntityId: string; acsUrl: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${xmlEscape(params.spEntityId)}">
  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${xmlEscape(params.acsUrl)}" index="1" isDefault="true"/>
  </md:SPSSODescriptor>
</md:EntityDescriptor>`;
}

/** Build SP-initiated SAML 2.0 HTTP-Redirect AuthnRequest URL. */
export function buildSamlAuthnRequestUrl(params: {
  idpSsoUrl: string;
  spEntityId: string;
  acsUrl: string;
  relayState: string;
  nameIdFormat?: string;
}): { requestId: string; redirectUrl: string } {
  const requestId = `id-${crypto.randomBytes(16).toString("hex")}`;
  const issueInstant = new Date().toISOString();
  const nameIdFormat = params.nameIdFormat?.trim() || "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress";

  const xml = `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${requestId}" Version="2.0" IssueInstant="${issueInstant}" Destination="${xmlEscape(params.idpSsoUrl)}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" AssertionConsumerServiceURL="${xmlEscape(params.acsUrl)}"><saml:Issuer>${xmlEscape(params.spEntityId)}</saml:Issuer><samlp:NameIDPolicy Format="${xmlEscape(nameIdFormat)}" AllowCreate="true"/></samlp:AuthnRequest>`;

  const deflated = deflateRawSync(Buffer.from(xml, "utf8")).toString("base64");
  const url = new URL(params.idpSsoUrl);
  url.searchParams.set("SAMLRequest", deflated);
  url.searchParams.set("RelayState", params.relayState);
  return { requestId, redirectUrl: url.toString() };
}

/**
 * Lightweight XML helpers for extracting SAML 2.0 elements & validating enveloped XMLDSig signatures
 * using Node's native `node:crypto` (RSA-SHA256 / RSA-SHA1).
 */
function findElementWithTag(xml: string, localName: string): string | null {
  const re = new RegExp(`<([a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>[\\s\\S]*?<\\/([a-zA-Z0-9_-]+:)?${localName}>`, "i");
  const m = xml.match(re);
  return m ? m[0] : null;
}

function getAttr(tagOpen: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = tagOpen.match(re);
  return m ? xmlUnescape(m[1] ?? m[2] ?? "") : null;
}

function getInnerText(xml: string, localName: string): string | null {
  const re = new RegExp(`<([a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/([a-zA-Z0-9_-]+:)?${localName}>`, "i");
  const m = xml.match(re);
  return m ? xmlUnescape(m[2].trim()) : null;
}

function stripXmlSignature(xml: string): string {
  return xml.replace(/<([a-zA-Z0-9_-]+:)?Signature(?:\s[^>]*)?>[\s\S]*?<\/([a-zA-Z0-9_-]+:)?Signature>/gi, "");
}

function extractHashAlgFromUri(uri: string | null): "sha256" | "sha384" | "sha512" | "sha1" | null {
  const u = (uri ?? "").toLowerCase();
  if (u.includes("sha256")) return "sha256";
  if (u.includes("sha384")) return "sha384";
  if (u.includes("sha512")) return "sha512";
  if (u.includes("sha1")) return "sha1";
  return null;
}

function verifyXmlSignature(xml: string, idpCertPem: string): { valid: boolean; reason?: string } {
  const sigBlock = findElementWithTag(xml, "Signature");
  if (!sigBlock) {
    return { valid: false, reason: "SAML response is missing a cryptographic XML Signature" };
  }
  const signedInfo = findElementWithTag(sigBlock, "SignedInfo");
  const sigValueRaw = getInnerText(sigBlock, "SignatureValue");
  if (!signedInfo || !sigValueRaw) {
    return { valid: false, reason: "SAML XML Signature is missing SignedInfo or SignatureValue" };
  }

  const sigMethodTag = signedInfo.match(/<([a-zA-Z0-9_-]+:)?SignatureMethod[^>]*>/i)?.[0] ?? "";
  const sigAlg = extractHashAlgFromUri(getAttr(sigMethodTag, "Algorithm"));
  if (!sigAlg) {
    return { valid: false, reason: "Unsupported SAML SignatureMethod algorithm" };
  }

  const refTag = signedInfo.match(/<([a-zA-Z0-9_-]+:)?Reference[^>]*>/i)?.[0] ?? "";
  const refUri = getAttr(refTag, "URI");
  const digestMethodTag = signedInfo.match(/<([a-zA-Z0-9_-]+:)?DigestMethod[^>]*>/i)?.[0] ?? "";
  const digestAlg = extractHashAlgFromUri(getAttr(digestMethodTag, "Algorithm"));
  const expectedDigest = getInnerText(signedInfo, "DigestValue")?.replace(/\s+/g, "") ?? "";

  if (!digestAlg || !expectedDigest) {
    return { valid: false, reason: "SAML Signature Reference is missing DigestMethod or DigestValue" };
  }

  // Locate referenced element (by ID="#..." or root Assertion/Response)
  let targetElement: string | null = null;
  if (refUri && refUri.startsWith("#")) {
    const idVal = refUri.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const idRe = new RegExp(`<([a-zA-Z0-9_-]+:)?(Assertion|Response)\\b[^>]*\\bID="${idVal}"[^>]*>[\\s\\S]*?<\\/([a-zA-Z0-9_-]+:)?\\2>`, "i");
    const match = xml.match(idRe);
    targetElement = match ? match[0] : null;
  } else {
    targetElement = findElementWithTag(xml, "Assertion") ?? findElementWithTag(xml, "Response");
  }
  if (!targetElement) {
    return { valid: false, reason: "SAML Signature Reference URI does not match Response or Assertion" };
  }

  // Strip enveloped <Signature> and check digest
  const canonicalTarget = stripXmlSignature(targetElement);
  const actualDigest = crypto.createHash(digestAlg).update(canonicalTarget, "utf8").digest("base64");
  if (actualDigest !== expectedDigest) {
    return { valid: false, reason: "SAML Assertion/Response digest mismatch (payload may have been altered)" };
  }

  // Verify SignatureValue over SignedInfo using IdP X.509 certificate public key
  try {
    const pem = normalizeCertPem(idpCertPem);
    const cert = new crypto.X509Certificate(pem);
    const sigBytes = Buffer.from(sigValueRaw.replace(/\s+/g, ""), "base64");

    // Check SignedInfo directly; also check with inherited xmlns:ds if SignedInfo omitted it
    const candidates = [signedInfo];
    if (!/xmlns(:ds)?=/.test(signedInfo.slice(0, signedInfo.indexOf(">") + 1))) {
      const dsPrefixMatch = signedInfo.match(/^<([a-zA-Z0-9_-]+):SignedInfo/);
      if (dsPrefixMatch) {
        const p = dsPrefixMatch[1];
        candidates.push(signedInfo.replace(`<${p}:SignedInfo`, `<${p}:SignedInfo xmlns:${p}="http://www.w3.org/2000/09/xmldsig#"`));
      } else {
        candidates.push(signedInfo.replace("<SignedInfo", '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#"'));
      }
    }

    const ok = candidates.some((si) => {
      const verifier = crypto.createVerify(sigAlg);
      verifier.update(si, "utf8");
      verifier.end();
      return verifier.verify(cert.publicKey, sigBytes);
    });
    if (!ok) {
      return { valid: false, reason: "SAML cryptographic signature verification failed against IdP certificate" };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      reason: `SAML certificate/signature check error: ${err instanceof Error ? err.message : "unknown"}`,
    };
  }
}

function extractSamlAttributes(assertionXml: string): Record<string, string[]> {
  const attrs: Record<string, string[]> = {};
  const attrRe = /<([a-zA-Z0-9_-]+:)?Attribute\b([^>]*)>([\s\S]*?)<\/([a-zA-Z0-9_-]+:)?Attribute>/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(assertionXml)) !== null) {
    const attrTag = m[2];
    const body = m[3];
    const name = getAttr(attrTag, "Name") || getAttr(attrTag, "FriendlyName");
    if (!name) continue;
    const vals: string[] = [];
    const valRe = /<([a-zA-Z0-9_-]+:)?AttributeValue\b[^>]*>([\s\S]*?)<\/([a-zA-Z0-9_-]+:)?AttributeValue>/gi;
    let vm: RegExpExecArray | null;
    while ((vm = valRe.exec(body)) !== null) {
      const text = xmlUnescape(vm[2].trim());
      if (text) vals.push(text);
    }
    if (vals.length > 0) {
      attrs[name] = [...(attrs[name] ?? []), ...vals];
      const friendly = getAttr(attrTag, "FriendlyName");
      if (friendly && friendly !== name) {
        attrs[friendly] = [...(attrs[friendly] ?? []), ...vals];
      }
    }
  }
  return attrs;
}

/**
 * Validate a Base64-encoded SAML 2.0 Response from an HTTP-POST ACS callback.
 * Verifies XMLDSig digest + RSA signature, StatusCode, Conditions (NotBefore/NotOnOrAfter),
 * Audience, optional InResponseTo, and extracts NameID + attributes.
 */
export function validateSamlResponse(params: {
  samlResponseBase64: string;
  config: SamlProviderConfig;
  expectedSpEntityId: string;
  expectedInResponseTo?: string | null;
  nowMs?: number;
}): SsoAuthenticatedProfile {
  const xml = Buffer.from(params.samlResponseBase64, "base64").toString("utf8");
  if (!xml.includes("Response") || !xml.includes("Assertion")) {
    throw new Error("Invalid SAML Response XML");
  }

  // 1. Check SAML StatusCode
  const statusTag = xml.match(/<([a-zA-Z0-9_-]+:)?StatusCode[^>]*>/i)?.[0] ?? "";
  const statusValue = getAttr(statusTag, "Value") ?? "";
  if (!statusValue.endsWith(":Success")) {
    throw new Error(`SAML IdP returned non-success status: ${statusValue || "unknown"}`);
  }

  // 2. Cryptographic signature check (digest + X.509 RSA signature)
  const sigCheck = verifyXmlSignature(xml, params.config.idpCertPem);
  if (!sigCheck.valid) {
    throw new Error(sigCheck.reason || "SAML signature verification failed");
  }

  // 3. Optional InResponseTo check
  if (params.expectedInResponseTo) {
    const respOpen = xml.match(/<([a-zA-Z0-9_-]+:)?Response\b[^>]*>/i)?.[0] ?? "";
    const inRespTo = getAttr(respOpen, "InResponseTo");
    if (inRespTo && inRespTo !== params.expectedInResponseTo) {
      throw new Error("SAML InResponseTo does not match pending AuthnRequest");
    }
  }

  const assertion = findElementWithTag(xml, "Assertion");
  if (!assertion) {
    throw new Error("SAML Response does not contain an Assertion");
  }

  // 4. Optional IdP EntityID check
  if (params.config.idpEntityId?.trim()) {
    const issuer = getInnerText(assertion, "Issuer") ?? getInnerText(xml, "Issuer");
    if (issuer && issuer !== params.config.idpEntityId.trim()) {
      throw new Error(`SAML Issuer mismatch: expected ${params.config.idpEntityId}, got ${issuer}`);
    }
  }

  // 5. Conditions time window + Audience
  const nowMs = params.nowMs ?? Date.now();
  const skewMs = 5 * 60_000;
  const condTag = assertion.match(/<([a-zA-Z0-9_-]+:)?Conditions\b[^>]*>/i)?.[0] ?? "";
  if (condTag) {
    const notBefore = getAttr(condTag, "NotBefore");
    const notOnOrAfter = getAttr(condTag, "NotOnOrAfter");
    if (notBefore && nowMs < new Date(notBefore).getTime() - skewMs) {
      throw new Error("SAML Assertion is not valid yet (NotBefore)");
    }
    if (notOnOrAfter && nowMs >= new Date(notOnOrAfter).getTime() + skewMs) {
      throw new Error("SAML Assertion has expired (NotOnOrAfter)");
    }
  }

  const audience = getInnerText(assertion, "Audience");
  if (audience && audience !== params.expectedSpEntityId) {
    throw new Error(`SAML Audience mismatch: expected ${params.expectedSpEntityId}, got ${audience}`);
  }

  // 6. Extract NameID + Attributes
  const nameId = getInnerText(assertion, "NameID")?.trim() ?? "";
  const attrs = extractSamlAttributes(assertion);

  const pickFirst = (keys: Array<string | undefined>): string | null => {
    for (const k of keys) {
      if (!k) continue;
      if (attrs[k]?.[0]) return attrs[k][0];
    }
    return null;
  };

  const emailRaw =
    pickFirst([
      params.config.emailAttribute,
      "email",
      "mail",
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn",
    ]) ?? (nameId.includes("@") ? nameId : null);

  if (!emailRaw || !emailRaw.includes("@")) {
    throw new Error("SAML Assertion did not include a valid email address");
  }

  const name = pickFirst([
    params.config.nameAttribute,
    "displayName",
    "name",
    "http://schemas.microsoft.com/identity/claims/displayname",
    "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name",
  ]);

  const groupKeys = [
    params.config.groupsAttribute,
    "groups",
    "memberOf",
    "roles",
    "http://schemas.microsoft.com/ws/2008/06/identity/claims/groups",
    "http://schemas.microsoft.com/ws/2008/06/identity/claims/role",
  ].filter(Boolean) as string[];
  const groups = Array.from(
    new Set(groupKeys.flatMap((k) => attrs[k] ?? []).map((g) => g.trim()).filter(Boolean)),
  );

  return {
    subject: nameId || emailRaw.toLowerCase(),
    email: emailRaw.toLowerCase(),
    name,
    groups,
    rawClaims: { nameId, attributes: attrs },
  };
}

/** Validate a configured SAML IdP X.509 certificate for the Admin Console "Test" button. */
export function validateSamlConfig(
  config: SamlProviderConfig,
): { ok: true; subject: string; validTo: string } | { ok: false; error: string } {
  try {
    new URL(config.idpSsoUrl);
  } catch {
    return { ok: false, error: "Invalid IdP SSO URL" };
  }
  try {
    const cert = new crypto.X509Certificate(normalizeCertPem(config.idpCertPem));
    return { ok: true, subject: cert.subject, validTo: cert.validTo };
  } catch (err) {
    return {
      ok: false,
      error: `Invalid X.509 IdP certificate PEM: ${err instanceof Error ? err.message : "parse error"}`,
    };
  }
}

/** Helper used in tests (and tooling) to produce a real XMLDSig-signed SAML 2.0 Response. */
export function signSamlResponseXml(params: {
  assertionXml: string;
  assertionId: string;
  issuer: string;
  privateKeyPem: string;
  inResponseTo?: string;
}): string {
  const digest = crypto.createHash("sha256").update(params.assertionXml, "utf8").digest("base64");
  const signedInfo = `<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#${params.assertionId}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;

  const signer = crypto.createSign("sha256");
  signer.update(signedInfo, "utf8");
  signer.end();
  const sigValue = signer.sign(params.privateKeyPem, "base64");
  const sigXml = `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${signedInfo}<ds:SignatureValue>${sigValue}</ds:SignatureValue></ds:Signature>`;

  // Inject enveloped Signature inside the Assertion right after <saml:Issuer>...</saml:Issuer>
  const signedAssertion = params.assertionXml.replace(
    /(<\/saml:Issuer>)/i,
    `$1${sigXml}`,
  );
  const inRespAttr = params.inResponseTo ? ` InResponseTo="${xmlEscape(params.inResponseTo)}"` : "";
  return `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="resp-${crypto.randomBytes(8).toString("hex")}" Version="2.0" IssueInstant="${new Date().toISOString()}"${inRespAttr}><saml:Issuer>${xmlEscape(params.issuer)}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${signedAssertion}</samlp:Response>`;
}

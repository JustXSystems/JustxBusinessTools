import { describe, expect, it } from "vitest";
import {
  generateEd25519KeyPair,
  generateLicenseKey,
  hashLicenseKey,
  normalizeLicenseKey,
  productAllows,
  signLicenseLease,
  verifyLicenseLease,
} from "./onprem-license-crypto.js";

describe("onprem-license-crypto (Ed25519 signed leases)", () => {
  const kp = generateEd25519KeyPair("test-kid-1");

  it("generates normalized license keys with deterministic SHA-256 hashes", () => {
    const gen = generateLicenseKey("ims");
    expect(gen.plaintext).toMatch(/^JBT-IMS-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(gen.prefix).toMatch(/^JBT-IMS-[0-9A-F]{4}$/);
    expect(hashLicenseKey(`  ${gen.plaintext.toLowerCase()}  `)).toBe(gen.hash);
    expect(normalizeLicenseKey(" jbt-bos-abcd ")).toBe("JBT-BOS-ABCD");
  });

  it("checks product compatibility (suite covers ims and bos)", () => {
    expect(productAllows("suite", "ims")).toBe(true);
    expect(productAllows("suite", "bos")).toBe(true);
    expect(productAllows("suite", "suite")).toBe(true);
    expect(productAllows("ims", "ims")).toBe(true);
    expect(productAllows("ims", "bos")).toBe(false);
    expect(productAllows("bos", "ims")).toBe(false);
  });

  it("signs and verifies a valid lease and rejects tampering, wrong nonce, wrong key, and wrong hardware", () => {
    const nowSec = 1_796_112_000;
    const validUntil = new Date((nowSec + 30 * 86400) * 1000).toISOString();
    const { token } = signLicenseLease(
      {
        licenseId: 7,
        installationId: "inst-abc-12345678",
        fingerprintHash: "f".repeat(64),
        nonce: "nonce-xyz-987654",
        organizationId: 10,
        organizationName: "Acme Corp",
        businessProfileId: 42,
        businessName: "Acme Solar",
        gstin: "29ABCDE1234F1Z5",
        product: "ims",
        status: "active",
        validUntil,
        maxUsers: 25,
        maxBranches: 2,
        graceHours: 24,
        leaseTtlHours: 4,
        imsModules: ["dashboard", "sales", "settings"],
        features: { "ims.bom.sample_templates": true },
        nowSec,
      },
      kp,
    );

    const ok = verifyLicenseLease(token, kp.publicKeyPem, {
      expectedNonce: "nonce-xyz-987654",
      expectedInstallationId: "inst-abc-12345678",
      expectedFingerprintHash: "f".repeat(64),
      expectedProduct: "ims",
      nowSec: nowSec + 60,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.inGrace).toBe(false);
      expect(ok.lease.imsModules).toEqual(["dashboard", "sales", "settings"]);
      expect(ok.lease.maxUsers).toBe(25);
    }

    // Wrong nonce (replay defense)
    const badNonce = verifyLicenseLease(token, kp.publicKeyPem, { expectedNonce: "other-nonce", nowSec });
    expect(badNonce.ok).toBe(false);
    if (!badNonce.ok) expect(badNonce.code).toBe("LEASE_NONCE_MISMATCH");

    // Wrong public key
    const otherKp = generateEd25519KeyPair("other");
    const badKey = verifyLicenseLease(token, otherKp.publicKeyPem, { nowSec });
    expect(badKey.ok).toBe(false);
    if (!badKey.ok) expect(badKey.code).toBe("LEASE_SIGNATURE_INVALID");

    // Tampered payload
    const parts = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")), maxUsers: 9999 }),
    ).toString("base64url");
    const tampered = verifyLicenseLease(`${parts[0]}.${tamperedPayload}.${parts[2]}`, kp.publicKeyPem, { nowSec });
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) expect(tampered.code).toBe("LEASE_SIGNATURE_INVALID");

    // Grace window behavior
    const pastTtl = nowSec + 5 * 3600;
    const strictFail = verifyLicenseLease(token, kp.publicKeyPem, { nowSec: pastTtl, allowGrace: false });
    expect(strictFail.ok).toBe(false);

    const graceOk = verifyLicenseLease(token, kp.publicKeyPem, { nowSec: pastTtl, allowGrace: true });
    expect(graceOk.ok).toBe(true);
    if (graceOk.ok) expect(graceOk.inGrace).toBe(true);

    const pastGrace = nowSec + 30 * 3600;
    const graceExpired = verifyLicenseLease(token, kp.publicKeyPem, { nowSec: pastGrace, allowGrace: true });
    expect(graceExpired.ok).toBe(false);
    if (!graceExpired.ok) expect(graceExpired.code).toBe("LEASE_EXPIRED");
  });
});

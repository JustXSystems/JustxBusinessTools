import { pool } from "../db.js";

let ready: Promise<void> | null = null;

/** Ensures `pincode` on business_profiles for letterhead / PDF address line 2. */
export async function ensureProfilePincodeColumn(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      try {
        await pool.query(`ALTER TABLE business_profiles ADD COLUMN pincode VARCHAR(12) NULL`);
      } catch (err) {
        const e = err as { code?: string; errno?: number };
        if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
      }
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  await ready;
}

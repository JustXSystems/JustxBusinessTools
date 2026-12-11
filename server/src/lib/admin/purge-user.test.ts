import { describe, expect, it } from "vitest";
import { PurgeUserError } from "./purge-user.js";

describe("PurgeUserError", () => {
  it("carries an HTTP status", () => {
    const err = new PurgeUserError("nope", 404);
    expect(err.message).toBe("nope");
    expect(err.status).toBe(404);
    expect(err.name).toBe("PurgeUserError");
  });
});

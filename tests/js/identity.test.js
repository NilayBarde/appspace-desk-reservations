import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSessionJwt, parseLoginDetails, extractIdentity, waitForIdentity } from "../../docs/app/identity.js";

function makeJwt(payload) {
  const header = btoa(JSON.stringify({ alg: "HS256" }));
  const body = btoa(JSON.stringify(payload));
  return `${header}.${body}.signature`;
}

function makeLoginDetails(details) {
  return btoa(JSON.stringify(details));
}

describe("parseSessionJwt", () => {
  it("extracts id and name from a valid JWT", () => {
    const jwt = makeJwt({
      user: {
        DisplayName: "Jane Smith",
        CurrentAccess: { UserGuid: "user-guid-456" },
      },
    });
    const result = parseSessionJwt(jwt);
    assert.equal(result.id, "user-guid-456");
    assert.equal(result.name, "Jane Smith");
  });

  it("falls back to CloudAccountGuid when CurrentAccess.UserGuid is absent", () => {
    const jwt = makeJwt({
      user: { DisplayName: "Jane Smith", CloudAccountGuid: "cloud-guid-789" },
    });
    const result = parseSessionJwt(jwt);
    assert.equal(result.id, "cloud-guid-789");
  });

  it("throws on JWT with no user field", () => {
    const jwt = makeJwt({ other: "data" });
    assert.throws(() => parseSessionJwt(jwt), /user/i);
  });

  it("throws on JWT with no id anywhere", () => {
    const jwt = makeJwt({ user: { DisplayName: "X" } });
    assert.throws(() => parseSessionJwt(jwt), /id/i);
  });

  it("throws on malformed JWT string", () => {
    assert.throws(() => parseSessionJwt("not-a-jwt"), /parse|decode/i);
  });

  it("handles base64url encoding (- and _ chars)", () => {
    const payload = { user: { DisplayName: "N", CurrentAccess: { UserGuid: "id" } } };
    const body = btoa(JSON.stringify(payload)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    const jwt = `header.${body}.sig`;
    const result = parseSessionJwt(jwt);
    assert.equal(result.id, "id");
  });
});

describe("parseLoginDetails", () => {
  it("extracts id and email", () => {
    const raw = makeLoginDetails({ session_currentUserId: "u1", session_useremail: "jane@disney.com" });
    const result = parseLoginDetails(raw);
    assert.equal(result.id, "u1");
    assert.equal(result.email, "jane@disney.com");
  });

  it("throws on malformed value", () => {
    assert.throws(() => parseLoginDetails("not-base64-json!!"), /parse|decode/i);
  });

  it("handles base64url encoding (- and _ chars)", () => {
    const raw = makeLoginDetails({ session_currentUserId: "u1", session_useremail: "jane@disney.com" })
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const result = parseLoginDetails(raw);
    assert.equal(result.email, "jane@disney.com");
  });
});

describe("extractIdentity", () => {
  const jwt = makeJwt({
    user: { DisplayName: "Jane Smith", CurrentAccess: { UserGuid: "jwt-id" } },
  });
  const loginDetails = makeLoginDetails({ session_currentUserId: "login-id", session_useremail: "jane@disney.com" });

  it("combines name from the JWT with id/email from loginDetails", () => {
    const result = extractIdentity({ jwt }, { loginDetails });
    assert.equal(result.name, "Jane Smith");
    assert.equal(result.id, "login-id");
    assert.equal(result.email, "jane@disney.com");
  });

  it("falls back to the JWT id and an empty email when loginDetails is missing", () => {
    const result = extractIdentity({ jwt }, {});
    assert.equal(result.id, "jwt-id");
    assert.equal(result.email, "");
  });

  it("falls back to the JWT id and an empty email when loginDetails doesn't parse", () => {
    const result = extractIdentity({ jwt }, { loginDetails: "garbage" });
    assert.equal(result.id, "jwt-id");
    assert.equal(result.email, "");
  });

  it("accepts base64url-encoded loginDetails", () => {
    const b64url = loginDetails.replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    const result = extractIdentity({ jwt }, { loginDetails: b64url });
    assert.equal(result.email, "jane@disney.com");
  });

  it("returns null when there is no JWT in session storage", () => {
    const result = extractIdentity({}, { loginDetails });
    assert.equal(result, null);
  });
});

describe("waitForIdentity", () => {
  const jwt = makeJwt({
    user: { DisplayName: "N", CurrentAccess: { UserGuid: "u" } },
  });

  it("returns at once when the session is already there", async () => {
    let sleeps = 0;
    const result = await waitForIdentity({ jwt }, {}, { sleep: async () => { sleeps++; } });
    assert.equal(result.id, "u");
    assert.equal(sleeps, 0);
  });

  it("waits until the session appears", async () => {
    const sessionStore = {};
    let sleeps = 0;
    const result = await waitForIdentity(sessionStore, {}, {
      intervalMs: 500,
      sleep: async () => { if (++sleeps === 3) sessionStore.jwt = jwt; },
    });
    assert.equal(result.id, "u");
    assert.equal(sleeps, 3);
  });

  it("gives up with null after the timeout", async () => {
    let sleeps = 0;
    const result = await waitForIdentity({}, {}, { timeoutMs: 2000, intervalMs: 500, sleep: async () => { sleeps++; } });
    assert.equal(result, null);
    assert.equal(sleeps, 4);
  });

  it("keeps polling instead of throwing when a partial JWT appears first", async () => {
    // Appspace can briefly write a JWT missing a usable id while a login or
    // workspace switch is still finishing.
    const partialJwt = makeJwt({ user: { DisplayName: "N" } });
    const sessionStore = { jwt: partialJwt };
    let sleeps = 0;
    const result = await waitForIdentity(sessionStore, {}, {
      intervalMs: 500,
      sleep: async () => { if (++sleeps === 2) sessionStore.jwt = jwt; },
    });
    assert.equal(result.id, "u");
    assert.equal(sleeps, 2);
  });

  it("gives up with null if the JWT stays partial past the timeout", async () => {
    const partialJwt = makeJwt({ user: { DisplayName: "N" } });
    const sessionStore = { jwt: partialJwt };
    let sleeps = 0;
    const result = await waitForIdentity(sessionStore, {}, {
      timeoutMs: 1000,
      intervalMs: 500,
      sleep: async () => { sleeps++; },
    });
    assert.equal(result, null);
    assert.equal(sleeps, 2);
  });
});

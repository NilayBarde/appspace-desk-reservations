import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../../docs/app/api.js";

function recordingFetch() {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    return { status: 200, json: async () => ({ items: [] }) };
  };
  return { fetchFn, calls };
}

describe("createApi requests", () => {
  // Appspace authenticates these same-origin requests via its session
  // cookie, not a bearer token, so no token header should be sent.
  it("relies on the same-origin session cookie instead of a token header", async () => {
    const { fetchFn, calls } = recordingFetch();
    const api = createApi(fetchFn);
    await api.getResourceEvents("r1", "2026-10-01", "2026-10-02");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.credentials, "same-origin");
    assert.equal("token" in calls[0].options.headers, false);
  });

  it("sends the same credentials mode on every request", async () => {
    const { fetchFn, calls } = recordingFetch();
    const api = createApi(fetchFn);
    await api.getResourceEvents("r1", "2026-10-01", "2026-10-02");
    await api.deleteReservation("res1");
    assert.deepEqual(calls.map((c) => c.options.credentials), ["same-origin", "same-origin"]);
  });
});

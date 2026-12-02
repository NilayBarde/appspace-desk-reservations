// Appspace now authenticates API requests with a session cookie (same-origin),
// not a bearer token — the session JWT no longer carries a usable API token at
// all. We still read the JWT for the user's display name, and pull id/email
// from the separate `loginDetails` entry Appspace keeps in localStorage.

export function parseSessionJwt(jwtString) {
  let parts;
  try {
    parts = jwtString.split(".");
    if (parts.length < 2) throw new Error("Not enough JWT segments");
  } catch {
    throw new Error("Failed to parse JWT: could not decode token");
  }

  let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  if (pad) b64 += "====".slice(pad);

  let payload;
  try {
    payload = JSON.parse(atob(b64));
  } catch {
    throw new Error("Failed to parse JWT: could not decode payload");
  }

  const user = payload.user;
  if (!user) throw new Error("JWT payload missing user field");

  const id = (user.CurrentAccess && user.CurrentAccess.UserGuid) || user.CloudAccountGuid;
  if (!id) throw new Error("JWT payload missing a user id");

  return {
    id,
    name: user.DisplayName,
  };
}

// Appspace base64-encodes a small JSON blob here with the signed-in user's
// email and id (the JWT itself no longer carries an email field).
export function parseLoginDetails(rawValue) {
  const b64 = rawValue.replace(/-/g, "+").replace(/_/g, "/");
  let details;
  try {
    details = JSON.parse(atob(b64));
  } catch {
    throw new Error("Failed to parse login details: could not decode");
  }

  return {
    id: details.session_currentUserId,
    email: details.session_useremail,
  };
}

// Combines the JWT (name, fallback id) with loginDetails (preferred id, email).
// loginDetails is treated as a bonus source: if it's missing or unparsable we
// still return an identity from the JWT alone, just without an email.
export function extractIdentity(sessionStore, localStore) {
  const jwt = sessionStore && sessionStore.jwt;
  if (!jwt) return null;

  const fromJwt = parseSessionJwt(jwt);

  let email;
  let idFromLoginDetails;
  const loginDetailsRaw = localStore && localStore.loginDetails;
  if (loginDetailsRaw) {
    try {
      const fromLoginDetails = parseLoginDetails(loginDetailsRaw);
      email = fromLoginDetails.email;
      idFromLoginDetails = fromLoginDetails.id;
    } catch {
      // loginDetails is a bonus source — ignore if it doesn't parse.
    }
  }

  if (!email) {
    // Surface this loudly: a silently-missing email becomes a silently
    // dropped `email` key in the attendee object sent to Appspace's API
    // (JSON.stringify omits undefined properties), which is hard to notice.
    console.warn("[Desk Reservations] Could not determine user email from localStorage.loginDetails; booking will be created without an attendee email.");
  }

  return {
    id: idFromLoginDetails || fromJwt.id,
    name: fromJwt.name,
    email: email || "",
  };
}

// Poll storage for the session, which Appspace writes shortly after login
// finishes. Resolves to the identity, or null once timeoutMs passes without one.
export async function waitForIdentity(sessionStore, localStore, {
  timeoutMs = 20000,
  intervalMs = 500,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  let waited = 0;
  for (;;) {
    // Appspace can briefly write a partial session while logging in or
    // switching workspaces. Treat parse failures as "not ready yet" instead
    // of aborting the wait.
    let identity = null;
    try {
      identity = extractIdentity(sessionStore, localStore);
    } catch {
      identity = null;
    }
    if (identity || waited >= timeoutMs) return identity;
    await sleep(intervalMs);
    waited += intervalMs;
  }
}

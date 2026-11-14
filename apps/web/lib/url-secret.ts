export interface RoomCredentials {
  sessionId: string;
  roomSecretHex: string;
}

/**
 * Extracts Room Secret credentials from a full URL, hash string, or fragment.
 * Format expected: `#room=<sessionId>&key=<roomSecretHex>`
 */
export function parseRoomCredentials(
  input: string
): RoomCredentials | null {
  if (!input) return null;

  let hash = input;
  const hashIndex = input.indexOf("#");
  if (hashIndex !== -1) {
    hash = input.slice(hashIndex + 1);
  } else if (hash.startsWith("#")) {
    hash = hash.slice(1);
  }

  if (!hash) return null;

  try {
    const params = new URLSearchParams(hash);
    const sessionId = params.get("room")?.trim();
    const roomSecretHex = params.get("key")?.trim();

    if (!sessionId || !roomSecretHex) {
      return null;
    }

    return {
      sessionId,
      roomSecretHex,
    };
  } catch {
    return null;
  }
}

/**
 * Formats a shareable URL containing the room ID and room secret in the URL hash fragment.
 */
export function formatShareableUrl(
  baseUrl: string,
  credentials: RoomCredentials
): string {
  const cleanBase = baseUrl.replace(/#.*$/, "");
  return `${cleanBase}#room=${encodeURIComponent(
    credentials.sessionId
  )}&key=${encodeURIComponent(credentials.roomSecretHex)}`;
}

/**
 * Strips the URL fragment immediately from window history via `replaceState`
 * to prevent secret leakage in browser history, logs, or Referer headers.
 */
export function scrubRoomCredentialsFromUrl(
  historyApi?: History,
  locationApi?: Location
): void {
  const historyObj =
    historyApi || (typeof window !== "undefined" ? window.history : undefined);
  const locationObj =
    locationApi || (typeof window !== "undefined" ? window.location : undefined);

  if (!historyObj || !locationObj) return;

  try {
    const cleanPath = `${locationObj.pathname}${locationObj.search}`;
    historyObj.replaceState(null, "", cleanPath);
  } catch (err) {
    console.warn("Failed to scrub URL hash fragment:", err);
  }
}

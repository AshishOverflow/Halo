import { describe, it, expect, vi } from "vitest";
import {
  parseRoomCredentials,
  formatShareableUrl,
  scrubRoomCredentialsFromUrl,
} from "./url-secret";

describe("Seam 1: URL Hash Secret & Scrubbing Engine", () => {
  const sampleSessionId = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const sampleKey = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";

  it("parses valid room credentials from a full URL hash", () => {
    const url = `https://halo.app/#room=${sampleSessionId}&key=${sampleKey}`;
    const result = parseRoomCredentials(url);
    expect(result).toEqual({
      sessionId: sampleSessionId,
      roomSecretHex: sampleKey,
    });
  });

  it("parses credentials from a hash-only string with or without leading hash", () => {
    const withHash = `#room=${sampleSessionId}&key=${sampleKey}`;
    expect(parseRoomCredentials(withHash)).toEqual({
      sessionId: sampleSessionId,
      roomSecretHex: sampleKey,
    });

    const withoutHash = `room=${sampleSessionId}&key=${sampleKey}`;
    expect(parseRoomCredentials(withoutHash)).toEqual({
      sessionId: sampleSessionId,
      roomSecretHex: sampleKey,
    });
  });

  it("returns null for URLs or hashes missing required parameters", () => {
    expect(parseRoomCredentials("https://halo.app/")).toBeNull();
    expect(parseRoomCredentials("#room=123")).toBeNull();
    expect(parseRoomCredentials("#key=abc")).toBeNull();
    expect(parseRoomCredentials("")).toBeNull();
  });

  it("formats shareable URLs containing room and key in the hash fragment", () => {
    const url = formatShareableUrl("https://halo.app/transfer", {
      sessionId: sampleSessionId,
      roomSecretHex: sampleKey,
    });
    expect(url).toBe(
      `https://halo.app/transfer#room=${sampleSessionId}&key=${sampleKey}`
    );
  });

  it("scrubs the hash fragment immediately using history.replaceState to prevent credential leakage", () => {
    const replaceStateMock = vi.fn();
    const fakeHistory = { replaceState: replaceStateMock } as unknown as History;
    const fakeLocation = {
      pathname: "/transfer",
      search: "?ref=test",
      hash: `#room=${sampleSessionId}&key=${sampleKey}`,
    } as unknown as Location;

    scrubRoomCredentialsFromUrl(fakeHistory, fakeLocation);

    expect(replaceStateMock).toHaveBeenCalledTimes(1);
    expect(replaceStateMock).toHaveBeenCalledWith(
      null,
      "",
      "/transfer?ref=test"
    );
  });
});

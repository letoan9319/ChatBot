import { describe, expect, it } from "vitest";
import { filterNonClearingCookies, isCookieClearing } from "./session-cookies";

describe("session-cookies guard", () => {
  it("identifies empty, maxAge=0, and expired cookies as clearing operations", () => {
    const now = 1_700_000_000_000;
    expect(isCookieClearing({ name: "sb-auth", value: "" }, now)).toBe(true);
    expect(
      isCookieClearing({ name: "sb-auth", value: "abc", options: { maxAge: 0 } }, now),
    ).toBe(true);
    expect(
      isCookieClearing(
        { name: "sb-auth", value: "abc", options: { expires: new Date(now - 5000) } },
        now,
      ),
    ).toBe(true);
    expect(
      isCookieClearing(
        { name: "sb-auth", value: "abc", options: { expires: now - 5000 } },
        now,
      ),
    ).toBe(true);

    expect(
      isCookieClearing(
        { name: "sb-auth", value: "fresh-token", options: { maxAge: 34_560_000 } },
        now,
      ),
    ).toBe(false);
    expect(
      isCookieClearing(
        { name: "sb-auth", value: "fresh-token", options: { expires: new Date(now + 60_000) } },
        now,
      ),
    ).toBe(false);
  });

  it("drops clearing cookies while retaining valid rotated session cookies", () => {
    const now = 1_700_000_000_000;
    const items = [
      { name: "sb-project-auth-token.0", value: "", options: { maxAge: 0, path: "/" } },
      { name: "sb-project-auth-token.1", value: "", options: { maxAge: 0, path: "/" } },
      {
        name: "sb-project-auth-token",
        value: "base64-new-session",
        options: { maxAge: 34_560_000, path: "/" },
      },
    ];

    expect(filterNonClearingCookies(items, now)).toEqual([
      {
        name: "sb-project-auth-token",
        value: "base64-new-session",
        options: { maxAge: 34_560_000, path: "/" },
      },
    ]);
  });
});

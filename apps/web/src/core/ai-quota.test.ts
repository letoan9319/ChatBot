import { describe, expect, it } from "vitest";
import {
  computeLiveQuota,
  formatRemainingTime,
  formatResetClock,
  quotaRatio,
  quotaSeverity,
} from "./ai-quota";
import type { AiQuota } from "./types";

const baseQuota: AiQuota = {
  exempt: false,
  limited: false,
  blocked_by: null,
  retry_after_seconds: 0,
  timezone: "Asia/Ho_Chi_Minh",
  burst: { used: 0, limit: 1, remaining: 1, window_seconds: 5, reset_at: null },
  window_5h: { used: 10, limit: 50, remaining: 40, window_seconds: 18000, reset_at: "2026-12-16T12:00:00Z" },
  daily: { used: 20, limit: 100, remaining: 80, reset_at: "2026-12-16T17:00:00Z" },
};

describe("ai-quota helpers", () => {
  it("computes clamped percentages and severity thresholds", () => {
    expect(quotaRatio(0, 100)).toBe(0);
    expect(quotaRatio(75, 100)).toBe(75);
    expect(quotaRatio(150, 100)).toBe(100);
    expect(quotaRatio(5, 0)).toBe(0);

    expect(quotaSeverity(20, false)).toBe("normal");
    expect(quotaSeverity(75, false)).toBe("warning");
    expect(quotaSeverity(95, false)).toBe("critical");
    expect(quotaSeverity(100, true)).toBe("exempt");
  });

  it("formats Vietnamese durations and Vietnam reset clocks", () => {
    expect(formatRemainingTime(0)).toBe("0 giây");
    expect(formatRemainingTime(4.2)).toBe("5 giây");
    expect(formatRemainingTime(125)).toBe("3 phút");
    expect(formatRemainingTime(3600)).toBe("1 giờ");
    expect(formatRemainingTime(5100)).toBe("1 giờ 25 phút");
    expect(formatResetClock("2026-12-16T17:00:00Z")).toBe("00:00");
    expect(formatResetClock(null)).toBe("—");
  });

  it("clears expired 5-second burst limits dynamically and respects daily/5h limits", () => {
    const now = Date.parse("2026-12-16T10:00:00Z");
    const bursted: AiQuota = {
      ...baseQuota,
      limited: true,
      blocked_by: "burst",
      retry_after_seconds: 4,
      burst: { used: 1, limit: 1, remaining: 0, window_seconds: 5, reset_at: "2026-12-16T10:00:04Z" },
    };

    const active = computeLiveQuota(bursted, now);
    expect(active?.limited).toBe(true);
    expect(active?.blocked_by).toBe("burst");
    expect(active?.retry_after_seconds).toBe(4);
    expect(active?.burst.remaining).toBe(0);

    const expired = computeLiveQuota(bursted, now + 4500);
    expect(expired?.limited).toBe(false);
    expect(expired?.blocked_by).toBeNull();
    expect(expired?.retry_after_seconds).toBe(0);
    expect(expired?.burst.remaining).toBe(1);

    const dailyLimited: AiQuota = {
      ...baseQuota,
      limited: true,
      blocked_by: "daily",
      retry_after_seconds: 3600,
      daily: { used: 100, limit: 100, remaining: 0, reset_at: "2026-12-16T17:00:00Z" },
    };
    const stillDaily = computeLiveQuota(dailyLimited, Date.parse("2026-12-16T16:30:00Z"));
    expect(stillDaily?.limited).toBe(true);
    expect(stillDaily?.blocked_by).toBe("daily");
    expect(stillDaily?.retry_after_seconds).toBe(1800);

    const adminQuota = computeLiveQuota({ ...dailyLimited, exempt: true }, now);
    expect(adminQuota?.limited).toBe(false);
    expect(adminQuota?.blocked_by).toBeNull();
    expect(adminQuota?.retry_after_seconds).toBe(0);
  });
});

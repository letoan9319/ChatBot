import type { AiQuota } from "./types";

export type QuotaSeverity = "exempt" | "normal" | "warning" | "critical";

const resetClockFormatter = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Ho_Chi_Minh",
});

export function quotaRatio(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
}

export function quotaSeverity(ratio: number, exempt: boolean): QuotaSeverity {
  if (exempt) return "exempt";
  if (ratio >= 95) return "critical";
  if (ratio >= 75) return "warning";
  return "normal";
}

export function formatRemainingTime(seconds: number): string {
  const safe = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  if (safe < 60) return `${safe} giây`;
  const totalMinutes = Math.ceil(safe / 60);
  if (totalMinutes < 60) return `${totalMinutes} phút`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} giờ ${minutes} phút` : `${hours} giờ`;
}

export function formatResetClock(isoString: string | null): string {
  if (!isoString) return "—";
  const parsed = Date.parse(isoString);
  if (Number.isNaN(parsed)) return "—";
  return resetClockFormatter.format(new Date(parsed));
}

export function secondsUntilReset(isoString: string | null, nowMs = Date.now()): number {
  if (!isoString) return 0;
  const parsed = Date.parse(isoString);
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.ceil((parsed - nowMs) / 1000));
}

export function computeLiveQuota(quota: AiQuota | null, nowMs = Date.now()): AiQuota | null {
  if (!quota) return null;

  const burstSeconds = secondsUntilReset(quota.burst.reset_at, nowMs);
  const burstActive = quota.burst.used >= quota.burst.limit && burstSeconds > 0;
  const liveBurst = burstActive
    ? quota.burst
    : {
        ...quota.burst,
        used: 0,
        remaining: quota.burst.limit,
        reset_at: null,
      };

  const w5hSeconds = secondsUntilReset(quota.window_5h.reset_at, nowMs);
  const w5hBlocked = quota.window_5h.remaining <= 0 && w5hSeconds > 0;

  const dailySeconds = secondsUntilReset(quota.daily.reset_at, nowMs);
  const dailyBlocked = quota.daily.remaining <= 0 && dailySeconds > 0;

  const blockedBy: AiQuota["blocked_by"] = quota.exempt
    ? null
    : dailyBlocked
      ? "daily"
      : w5hBlocked
        ? "window_5h"
        : burstActive
          ? "burst"
          : null;

  const retryAfterSeconds =
    quota.exempt || blockedBy === null
      ? 0
      : Math.max(
          burstActive ? burstSeconds : 0,
          w5hBlocked ? w5hSeconds : 0,
          dailyBlocked ? dailySeconds : 0,
        );

  return {
    ...quota,
    limited: blockedBy !== null,
    blocked_by: blockedBy,
    retry_after_seconds: retryAfterSeconds,
    burst: liveBurst,
  };
}

export type CookieWrite = {
  name: string;
  value: string;
  options?: {
    maxAge?: number;
    expires?: Date | number;
  } & Record<string, unknown>;
};

export function isCookieClearing(item: CookieWrite, nowMs = Date.now()): boolean {
  if (item.value === "") return true;
  if (item.options?.maxAge === 0) return true;
  const expires = item.options?.expires;
  if (expires !== undefined) {
    const expMs = expires instanceof Date ? expires.getTime() : expires;
    if (Number.isFinite(expMs) && expMs <= nowMs - 1000) return true;
  }
  return false;
}

export function filterNonClearingCookies<T extends CookieWrite>(
  items: T[],
  nowMs = Date.now(),
): T[] {
  return items.filter((item) => !isCookieClearing(item, nowMs));
}

export type VisualTone = "primary" | "secondary" | "info" | "warn" | "neutral";

export type VisualParamSpec = {
  name: string;
  label?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
};

export const DEFAULT_PLOT_TONES: VisualTone[] = ["primary", "secondary", "info", "warn", "neutral"];
export const DEFAULT_VECTOR_TONES: VisualTone[] = ["primary", "info", "warn", "secondary", "neutral"];

const MAX_RAW_TEXT_LENGTH = 360;
const MAX_DISPLAY_TEXT_LENGTH = 140;

export const shortText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= MAX_RAW_TEXT_LENGTH;

export function clampLabel(text: string): string {
  return text.length <= MAX_DISPLAY_TEXT_LENGTH
    ? text
    : text.slice(0, MAX_DISPLAY_TEXT_LENGTH - 1).trimEnd() + "…";
}

export function cleanVisualText(value: string): string {
  return value
    .replace(/\t(ext)\{([^}]*)\}/g, "$2")
    .replace(/\t(anh?)(?=\s*[({])/g, "t$1")
    .replace(/\\(?:overrightarrow|overarrow|vec)\{([^}]*)\}/g, "$1")
    .replace(/\\(?:text|mathrm|operatorname|mathbf)\{([^}]*)\}/g, "$1")
    .replace(/\^\{\s*\\circ\s*\}|\^\\circ|\\circ\b/g, "\u00b0")
    .replace(/\\(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sqrt|cbrt|abs|exp|ln|log)\b/g, "$1")
    .replace(/\\cdot\b/g, "\u00b7")
    .replace(/\\times\b/g, "\u00d7")
    .replace(/\\alpha\b/g, "\u03b1")
    .replace(/\\beta\b/g, "\u03b2")
    .replace(/\\theta\b/g, "\u03b8")
    .replace(/\\phi\b/g, "\u03c6")
    .replace(/\\mu\b/g, "\u03bc")
    .replace(/\\pi\b/g, "\u03c0")
    .replace(/\\Delta\b/g, "\u0394")
    .replace(/\\omega\b/g, "\u03c9")
    .replace(/\\lambda\b/g, "\u03bb")
    .replace(/\\nabla\b/g, "\u2207")
    .replace(/\\partial\b/g, "\u2202")
    .replace(/\\infty\b/g, "\u221e")
    .replace(/_\{([^}]+)\}/g, "_$1")
    .replace(/\^\{([^}]+)\}/g, "^$1")
    .replace(/\\\(|\\\)/g, "")
    .replace(/\$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanShortText(value: unknown): string | undefined {
  if (!shortText(value)) return undefined;
  const cleaned = cleanVisualText(value);
  return cleaned.length > 0 ? clampLabel(cleaned) : undefined;
}

export function cleanExprText(raw: string): string {
  return raw
    .replace(/\t(anh?)(?=\s*[({])/g, "\\t$1")
    .replace(/\f(rac)(?=\s*\{)/g, "\\f$1")
    .trim()
    .replace(/^\$+|\$+$/g, "")
    .trim();
}

export function normalizeTone(value: unknown): VisualTone | undefined {
  if (typeof value !== "string") return undefined;
  const lowered = value.trim().toLowerCase();
  if (lowered === "primary" || lowered === "accent" || lowered === "green" || lowered === "success") {
    return "primary";
  }
  if (lowered === "secondary" || lowered === "purple") return "secondary";
  if (lowered === "info" || lowered === "blue") return "info";
  if (lowered === "warn" || lowered === "warning" || lowered === "yellow" || lowered === "danger" || lowered === "red") {
    return "warn";
  }
  if (lowered === "neutral" || lowered === "muted" || lowered === "gray") return "neutral";
  return undefined;
}

export function readFiniteNum(value: unknown, limit = 1e6): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim().replace(",", ".");
    if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && Math.abs(num) <= limit) return num;
    }
  }
  return undefined;
}

export function parseDomain(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const a = readFiniteNum(value[0]);
  const b = readFiniteNum(value[1]);
  if (a === undefined || b === undefined || a >= b) return null;
  return [a, b];
}

export function parseVisualParams(raw: unknown): VisualParamSpec[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parsed: VisualParamSpec[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, 3)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const rawName = typeof item.name === "string" ? item.name.trim() : "";
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,11}$/.test(rawName)) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key) || key === "x" || key === "y" || key === "t" || key === "pi" || key === "e") continue;
    const min = readFiniteNum(item.min);
    const max = readFiniteNum(item.max);
    const value = readFiniteNum(item.value);
    if (min === undefined || max === undefined || value === undefined || min >= max) continue;
    const stepRaw = item.step !== undefined && item.step !== null ? readFiniteNum(item.step) : undefined;
    const step = stepRaw !== undefined && stepRaw > 0 && stepRaw <= max - min ? stepRaw : undefined;
    const label = cleanShortText(item.label);
    seen.add(key);
    parsed.push({
      name: rawName,
      label,
      min,
      max,
      step,
      value: Math.min(max, Math.max(min, value)),
    });
  }
  return parsed.length > 0 ? parsed : undefined;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return "không xác định";
  const cleaned = Math.abs(value) < 1e-9 ? 0 : value;
  return new Intl.NumberFormat("vi-VN", {
    maximumFractionDigits: Math.abs(cleaned) >= 100 ? 1 : 2,
  }).format(cleaned);
}

export function buildInitialParamState(params?: VisualParamSpec[]): Record<string, number> {
  const initial: Record<string, number> = {};
  for (const param of params ?? []) {
    initial[param.name.toLowerCase()] = param.value;
  }
  return initial;
}

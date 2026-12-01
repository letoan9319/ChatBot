export type MathFn = (x: number) => number;

export type PlotPoint = {
  x: number;
  y: number;
};

export type PlotCurveSample = {
  segments: PlotPoint[][];
};

export type FunctionPlotSample = {
  curves: PlotCurveSample[];
  xDomain: [number, number];
  yDomain: [number, number];
  xTicks: number[];
  yTicks: number[];
};

const MAX_EXPR_LENGTH = 240;
const MAX_NORMALIZED_LENGTH = 360;
const MAX_TOKENS = 180;
const MAX_DEPTH = 32;
const ABSURD_VALUE = 1e6;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS: Record<string, MathFn> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  cot: (v) => Math.cos(v) / Math.sin(v),
  asin: Math.asin,
  arcsin: Math.asin,
  acos: Math.acos,
  arccos: Math.acos,
  atan: Math.atan,
  arctan: Math.atan,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  floor: Math.floor,
  ceil: Math.ceil,
  sign: Math.sign,
};

function expandLatexFrac(source: string): string {
  let result = source;
  for (let pass = 0; pass < 8; pass++) {
    const idx = result.indexOf("\\frac");
    if (idx === -1) break;
    let pos = idx + 5;
    while (pos < result.length && /\s/.test(result[pos])) pos++;
    if (result[pos] !== "{") break;
    const readGroup = (start: number): { content: string; end: number } | null => {
      if (result[start] !== "{") return null;
      let depth = 0;
      for (let i = start; i < result.length; i++) {
        if (result[i] === "{") depth++;
        else if (result[i] === "}") {
          depth--;
          if (depth === 0) {
            return { content: result.slice(start + 1, i), end: i + 1 };
          }
        }
      }
      return null;
    };
    const num = readGroup(pos);
    if (!num) break;
    let denStart = num.end;
    while (denStart < result.length && /\s/.test(result[denStart])) denStart++;
    const den = readGroup(denStart);
    if (!den) break;
    result = `${result.slice(0, idx)}((${num.content})/(${den.content}))${result.slice(den.end)}`;
  }
  return result;
}

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
};

function normalizeSuperscripts(source: string): string {
  return source.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+)/g, (group) => {
    const converted = Array.from(group, (ch) => (ch === "⁻" ? "-" : SUPERSCRIPT_DIGITS[ch] ?? ch)).join("");
    return converted.length > 1 || converted.startsWith("-") ? `^(${converted})` : `^${converted}`;
  });
}

function normalizeAbsBars(source: string): string {
  let result = source;
  for (let pass = 0; pass < 4; pass++) {
    const next = result.replace(/\|([^|]+)\|/g, "abs($1)");
    if (next === result) break;
    result = next;
  }
  return result;
}

export function normalizeMathExpr(raw: string): string {
  let normalized = raw.trim();
  if (!normalized || normalized.length > MAX_EXPR_LENGTH) return "";

  normalized = normalized
    .replace(/^(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\)|h\s*\(\s*x\s*\)|[pPqQ](?:_?\d+)?\s*\(\s*x\s*\))\s*=\s*/i, "")
    .trim();
  if (!normalized) return "";

  normalized = normalized
    .replace(/\\left/g, "")
    .replace(/\\right/g, "");
  normalized = expandLatexFrac(normalized);
  normalized = normalizeSuperscripts(normalized);
  normalized = normalizeAbsBars(normalized);

  normalized = normalized
    .replace(/\\(?:operatorname|mathrm)\{([a-zA-Z]+)\}/g, "$1")
    .replace(/\\cdot\b/g, "*")
    .replace(/\\times\b/g, "*")
    .replace(/[\u00d7\u00b7]/g, "*")
    .replace(/\u00f7/g, "/")
    .replace(/[\u2212\u2013]/g, "-")
    .replace(/\u03c0/g, "pi")
    .replace(/\*\*/g, "^")
    .replace(
      /\\(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sqrt|cbrt|abs|exp|ln|log|pi|floor|ceil|sign)\b/g,
      "$1",
    )
    .replace(/\btg(?=\s*[({])/gi, "tan")
    .replace(/\bcotg(?=\s*[({])/gi, "cot")
    .replace(/\barctg(?=\s*[({])/gi, "arctan")
    .replace(/\barccotg(?=\s*[({])/gi, "atan")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")");

  return normalized;
}

type Token =
  | { kind: "number"; value: number }
  | { kind: "var"; name: string }
  | { kind: "const"; value: number }
  | { kind: "func"; name: string }
  | { kind: "op"; op: "+" | "-" | "*" | "/" | "^" }
  | { kind: "lparen" }
  | { kind: "rparen" };

function needsImplicitMul(prev: Token, next: Token): boolean {
  const prevEndsValue =
    prev.kind === "number" ||
    prev.kind === "var" ||
    prev.kind === "const" ||
    prev.kind === "rparen";
  if (!prevEndsValue) return false;

  if (
    next.kind === "var" ||
    next.kind === "const" ||
    next.kind === "func" ||
    next.kind === "lparen"
  ) {
    return true;
  }
  if (prev.kind === "rparen" && next.kind === "number") {
    return true;
  }
  return false;
}

function tokenize(source: string, allowedVars: ReadonlySet<string>): Token[] | null {
  if (!source || source.length > MAX_NORMALIZED_LENGTH) return null;
  const rawTokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch >= "0" && ch <= "9" || (ch === "." && i + 1 < source.length && source[i + 1] >= "0" && source[i + 1] <= "9")) {
      const start = i;
      let sawDot = false;
      while (i < source.length) {
        const c = source[i];
        if (c >= "0" && c <= "9") {
          i++;
        } else if (c === "." && !sawDot) {
          sawDot = true;
          i++;
        } else {
          break;
        }
      }
      const num = Number(source.slice(start, i));
      if (!Number.isFinite(num)) return null;
      rawTokens.push({ kind: "number", value: num });
    } else if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z")) {
      const start = i;
      while (
        i < source.length &&
        ((source[i] >= "a" && source[i] <= "z") ||
          (source[i] >= "A" && source[i] <= "Z") ||
          (source[i] >= "0" && source[i] <= "9") ||
          source[i] === "_")
      ) {
        i++;
      }
      const ident = source.slice(start, i).toLowerCase();
      if (allowedVars.has(ident)) {
        rawTokens.push({ kind: "var", name: ident });
      } else if (Object.prototype.hasOwnProperty.call(CONSTANTS, ident)) {
        rawTokens.push({ kind: "const", value: CONSTANTS[ident] });
      } else if (Object.prototype.hasOwnProperty.call(FUNCTIONS, ident)) {
        rawTokens.push({ kind: "func", name: ident });
      } else {
        return null;
      }
    } else if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^") {
      rawTokens.push({ kind: "op", op: ch });
      i++;
    } else if (ch === "(") {
      rawTokens.push({ kind: "lparen" });
      i++;
    } else if (ch === ")") {
      rawTokens.push({ kind: "rparen" });
      i++;
    } else {
      return null;
    }

    if (rawTokens.length > MAX_TOKENS) return null;
  }

  if (rawTokens.length === 0) return null;

  const tokens: Token[] = [];
  for (const token of rawTokens) {
    const prev = tokens[tokens.length - 1];
    if (prev && needsImplicitMul(prev, token)) {
      tokens.push({ kind: "op", op: "*" });
      if (tokens.length > MAX_TOKENS) return null;
    }
    tokens.push(token);
  }
  return tokens;
}

type AstNode =
  | { type: "num"; value: number }
  | { type: "var"; name: string }
  | { type: "neg"; expr: AstNode }
  | { type: "bin"; op: "+" | "-" | "*" | "/" | "^"; left: AstNode; right: AstNode }
  | { type: "call"; fn: MathFn; arg: AstNode };

function parseTokens(tokens: Token[]): AstNode | null {
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseAdd = (depth: number): AstNode | null => {
    if (depth > MAX_DEPTH) return null;
    let left = parseMul(depth + 1);
    if (!left) return null;
    while (true) {
      const tok = peek();
      if (tok && tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
        consume();
        const right = parseMul(depth + 1);
        if (!right) return null;
        left = { type: "bin", op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseMul = (depth: number): AstNode | null => {
    if (depth > MAX_DEPTH) return null;
    let left = parseUnary(depth + 1);
    if (!left) return null;
    while (true) {
      const tok = peek();
      if (tok && tok.kind === "op" && (tok.op === "*" || tok.op === "/")) {
        consume();
        const right = parseUnary(depth + 1);
        if (!right) return null;
        left = { type: "bin", op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (depth: number): AstNode | null => {
    if (depth > MAX_DEPTH) return null;
    const tok = peek();
    if (tok && tok.kind === "op" && tok.op === "+") {
      consume();
      return parseUnary(depth + 1);
    }
    if (tok && tok.kind === "op" && tok.op === "-") {
      consume();
      const expr = parseUnary(depth + 1);
      return expr ? { type: "neg", expr } : null;
    }
    return parsePower(depth + 1);
  };

  const parsePower = (depth: number): AstNode | null => {
    if (depth > MAX_DEPTH) return null;
    const base = parsePrimary(depth + 1);
    if (!base) return null;
    const tok = peek();
    if (tok && tok.kind === "op" && tok.op === "^") {
      consume();
      const exponent = parseUnary(depth + 1);
      if (!exponent) return null;
      return { type: "bin", op: "^", left: base, right: exponent };
    }
    return base;
  };

  const parsePrimary = (depth: number): AstNode | null => {
    if (depth > MAX_DEPTH) return null;
    const tok = peek();
    if (!tok) return null;

    if (tok.kind === "number" || tok.kind === "const") {
      consume();
      return { type: "num", value: tok.value };
    }
    if (tok.kind === "var") {
      consume();
      return { type: "var", name: tok.name };
    }
    if (tok.kind === "func") {
      consume();
      const open = peek();
      if (!open || open.kind !== "lparen") return null;
      consume();
      const arg = parseAdd(depth + 1);
      if (!arg) return null;
      const close = peek();
      if (!close || close.kind !== "rparen") return null;
      consume();
      return { type: "call", fn: FUNCTIONS[tok.name], arg };
    }
    if (tok.kind === "lparen") {
      consume();
      const inner = parseAdd(depth + 1);
      if (!inner) return null;
      const close = peek();
      if (!close || close.kind !== "rparen") return null;
      consume();
      return inner;
    }
    return null;
  };

  const root = parseAdd(0);
  if (!root || pos !== tokens.length) return null;
  return root;
}

function evalAst(node: AstNode, env: Record<string, number>): number {
  switch (node.type) {
    case "num":
      return node.value;
    case "var":
      return env[node.name] ?? Number.NaN;
    case "neg":
      return -evalAst(node.expr, env);
    case "call":
      return node.fn(evalAst(node.arg, env));
    case "bin": {
      const l = evalAst(node.left, env);
      const r = evalAst(node.right, env);
      switch (node.op) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return l / r;
        case "^":
          return Math.pow(l, r);
      }
    }
  }
}

function compileAst(raw: string, baseVars: string[], paramNames: string[], stripPrefixRe?: RegExp): AstNode | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_EXPR_LENGTH) {
    return null;
  }
  const trimmed = stripPrefixRe ? raw.trim().replace(stripPrefixRe, "").trim() : raw;
  const normalized = normalizeMathExpr(trimmed);
  if (!normalized) return null;
  const allowedVars = new Set<string>(baseVars.map((v) => v.toLowerCase()));
  for (const name of paramNames) {
    const clean = name.trim().toLowerCase();
    if (/^[a-z][a-z0-9_]*$/.test(clean) && !Object.prototype.hasOwnProperty.call(CONSTANTS, clean) && !Object.prototype.hasOwnProperty.call(FUNCTIONS, clean)) {
      allowedVars.add(clean);
    }
  }
  const tokens = tokenize(normalized, allowedVars);
  if (!tokens) return null;
  return parseTokens(tokens);
}

export function compileMathExpr(raw: string): MathFn | null {
  const ast = compileAst(raw, ["x"], []);
  if (!ast) return null;
  return (x: number) => {
    if (!Number.isFinite(x)) return Number.NaN;
    const value = evalAst(ast, { x });
    return Number.isFinite(value) ? value : Number.NaN;
  };
}

export type ParameterizedMathFn = (x: number, params?: Record<string, number>) => number;
export type MathFn2D = (x: number, y: number, params?: Record<string, number>) => number;

export function compileParameterizedExpr(raw: string, paramNames: string[] = []): ParameterizedMathFn | null {
  const ast = compileAst(raw, ["x"], paramNames);
  if (!ast) return null;
  const normalizedKeys = paramNames.map((n) => n.trim().toLowerCase());
  return (x: number, params?: Record<string, number>) => {
    if (!Number.isFinite(x)) return Number.NaN;
    const env: Record<string, number> = { x };
    if (params) {
      for (const key of normalizedKeys) {
        const val = params[key] ?? params[Object.keys(params).find((k) => k.toLowerCase() === key) ?? ""];
        env[key] = typeof val === "number" && Number.isFinite(val) ? val : 0;
      }
    }
    const value = evalAst(ast, env);
    return Number.isFinite(value) ? value : Number.NaN;
  };
}

export function compileMathExpr2D(raw: string, paramNames: string[] = []): MathFn2D | null {
  const ast = compileAst(raw, ["x", "y"], paramNames, /^(?:z|f\s*\(\s*x\s*,\s*y\s*\)|g\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i);
  if (!ast) return null;
  const normalizedKeys = paramNames.map((n) => n.trim().toLowerCase());
  return (x: number, y: number, params?: Record<string, number>) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.NaN;
    const env: Record<string, number> = { x, y };
    if (params) {
      for (const key of normalizedKeys) {
        const val = params[key] ?? params[Object.keys(params).find((k) => k.toLowerCase() === key) ?? ""];
        env[key] = typeof val === "number" && Number.isFinite(val) ? val : 0;
      }
    }
    const value = evalAst(ast, env);
    return Number.isFinite(value) ? value : Number.NaN;
  };
}

export function compileParametricExpr(raw: string, paramNames: string[] = []): ParameterizedMathFn | null {
  const ast = compileAst(raw, ["t"], paramNames, /^(?:[xy](?:\s*\(\s*t\s*\))?)\s*=\s*/i);
  if (!ast) return null;
  const normalizedKeys = paramNames.map((n) => n.trim().toLowerCase());
  return (t: number, params?: Record<string, number>) => {
    if (!Number.isFinite(t)) return Number.NaN;
    const env: Record<string, number> = { t };
    if (params) {
      for (const key of normalizedKeys) {
        const val = params[key] ?? params[Object.keys(params).find((k) => k.toLowerCase() === key) ?? ""];
        env[key] = typeof val === "number" && Number.isFinite(val) ? val : 0;
      }
    }
    const value = evalAst(ast, env);
    return Number.isFinite(value) ? value : Number.NaN;
  };
}

export function numericGradient2D(
  fn: MathFn2D,
  x: number,
  y: number,
  params?: Record<string, number>,
): { fx: number; fy: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { fx: Number.NaN, fy: Number.NaN };
  const hx = Math.max(1e-4, Math.abs(x) * 1e-4);
  const hy = Math.max(1e-4, Math.abs(y) * 1e-4);
  const fx = (fn(x + hx, y, params) - fn(x - hx, y, params)) / (2 * hx);
  const fy = (fn(x, y + hy, params) - fn(x, y - hy, params)) / (2 * hy);
  return {
    fx: Number.isFinite(fx) ? fx : Number.NaN,
    fy: Number.isFinite(fy) ? fy : Number.NaN,
  };
}

export function hasTrigFunction(expr: string): boolean {
  return /(?:^|[^a-zA-Z])(?:sin|cos|tan|cot|tg|cotg)\s*[({]/i.test(expr);
}

export function piTicks(min: number, max: number): Array<{ value: number; label: string }> {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  const span = max - min;
  if (span > 6 * Math.PI + 1e-6 || span < Math.PI * 0.45) return [];
  const halfPi = Math.PI / 2;
  const kMin = Math.ceil((min - 1e-7) / halfPi);
  const kMax = Math.floor((max + 1e-7) / halfPi);
  const count = kMax - kMin + 1;
  const stepMultiple = count > 9 ? 2 : 1;
  const ticks: Array<{ value: number; label: string }> = [];
  for (let k = kMin; k <= kMax; k++) {
    if (stepMultiple === 2 && Math.abs(k) % 2 === 1) continue;
    const value = k * halfPi;
    let label: string;
    if (k === 0) label = "0";
    else if (k === 1) label = "π/2";
    else if (k === -1) label = "-π/2";
    else if (k % 2 === 0) {
      const m = k / 2;
      label = m === 1 ? "π" : m === -1 ? "-π" : `${m}π`;
    } else {
      label = `${k}π/2`;
    }
    ticks.push({ value, label });
  }
  return ticks;
}

export function numericDerivative(fn: MathFn, x: number, h?: number): number {
  if (!Number.isFinite(x)) return Number.NaN;
  const step = h && h > 0 && Number.isFinite(h) ? h : Math.max(1e-5, Math.abs(x) * 1e-5);
  const yPlus = fn(x + step);
  const yMinus = fn(x - step);
  if (Number.isFinite(yPlus) && Number.isFinite(yMinus)) {
    const slope = (yPlus - yMinus) / (2 * step);
    return Number.isFinite(slope) ? slope : Number.NaN;
  }
  const yCenter = fn(x);
  if (Number.isFinite(yPlus) && Number.isFinite(yCenter)) {
    const slope = (yPlus - yCenter) / step;
    return Number.isFinite(slope) ? slope : Number.NaN;
  }
  if (Number.isFinite(yMinus) && Number.isFinite(yCenter)) {
    const slope = (yCenter - yMinus) / step;
    return Number.isFinite(slope) ? slope : Number.NaN;
  }
  return Number.NaN;
}

export function niceTicks(min: number, max: number, targetCount = 6): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  const span = max - min;
  const roughStep = span / Math.max(2, targetCount - 1);
  if (!Number.isFinite(roughStep) || roughStep <= 0) return [];
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalized = roughStep / magnitude;
  const niceNorm =
    normalized <= 1.2 ? 1 : normalized <= 2.5 ? 2 : normalized <= 6 ? 5 : 10;
  const step = niceNorm * magnitude;
  if (!Number.isFinite(step) || step <= 0) return [];

  const eps = step * 1e-7;
  const first = Math.ceil((min - eps) / step) * step;
  const ticks: number[] = [];
  for (let i = 0; i < 40; i++) {
    const raw = first + i * step;
    if (raw > max + eps) break;
    const cleaned = Math.abs(raw) < eps ? 0 : Number(raw.toPrecision(12));
    if (cleaned >= min - eps && cleaned <= max + eps) {
      ticks.push(cleaned);
    }
  }
  return ticks;
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function computeRobustYDomain(values: number[]): [number, number] {
  const finite = values
    .filter((v) => Number.isFinite(v) && Math.abs(v) <= ABSURD_VALUE)
    .sort((a, b) => a - b);

  if (finite.length === 0) return [-5, 5];

  const q05 = quantile(finite, 0.05);
  const q10 = quantile(finite, 0.1);
  const q90 = quantile(finite, 0.9);
  const q95 = quantile(finite, 0.95);
  const coreSpan = Math.max(q90 - q10, 1e-4);

  const lowerFence = q05 - 2.5 * coreSpan;
  const upperFence = q95 + 2.5 * coreSpan;
  const kept = finite.filter((v) => v >= lowerFence && v <= upperFence);
  const target = kept.length >= 2 ? kept : finite;

  let yMin = target[0];
  let yMax = target[target.length - 1];

  if (Math.abs(yMax - yMin) < 1e-6) {
    const center = yMin;
    const pad = Math.max(1, Math.abs(center) * 0.25);
    yMin = center - pad;
    yMax = center + pad;
  } else {
    const pad = (yMax - yMin) * 0.1;
    yMin -= pad;
    yMax += pad;
  }

  return [yMin, yMax];
}

export function sampleFunctionPlot(
  fns: MathFn[],
  xDomain: [number, number],
  explicitYDomain?: [number, number],
  sampleCount = 240,
): FunctionPlotSample {
  const [xMin, xMax] = xDomain;
  const steps = Math.max(24, Math.min(600, Math.floor(sampleCount)));
  const dx = (xMax - xMin) / steps;

  const rawSamples: Array<Array<{ x: number; y: number }>> = fns.map((fn) => {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= steps; i++) {
      const x = i === steps ? xMax : xMin + i * dx;
      pts.push({ x, y: fn(x) });
    }
    return pts;
  });

  let yDomain: [number, number];
  if (
    explicitYDomain &&
    Number.isFinite(explicitYDomain[0]) &&
    Number.isFinite(explicitYDomain[1]) &&
    explicitYDomain[1] > explicitYDomain[0]
  ) {
    yDomain = [explicitYDomain[0], explicitYDomain[1]];
  } else {
    const allY: number[] = [];
    for (const curve of rawSamples) {
      for (const pt of curve) {
        if (Number.isFinite(pt.y)) allY.push(pt.y);
      }
    }
    yDomain = computeRobustYDomain(allY);
  }

  const [yMin, yMax] = yDomain;
  const ySpan = Math.max(yMax - yMin, 1e-6);
  const clipLow = yMin - ySpan * 2.5;
  const clipHigh = yMax + ySpan * 2.5;

  const curves: PlotCurveSample[] = rawSamples.map((pts, fnIdx) => {
    const fn = fns[fnIdx];
    const segments: PlotPoint[][] = [];
    let current: PlotPoint[] = [];

    for (let i = 0; i < pts.length; i++) {
      const { x, y } = pts[i];
      const valid = Number.isFinite(y) && y >= clipLow && y <= clipHigh;
      if (!valid) {
        if (current.length >= 2) segments.push(current);
        current = [];
        continue;
      }

      if (current.length > 0) {
        const prev = current[current.length - 1];
        const jump = Math.abs(y - prev.y);
        const signFlip = prev.y * y < 0;
        let shouldSplit = false;

        if (jump > ySpan * 1.2) {
          shouldSplit = true;
        } else if (signFlip && jump > ySpan * 0.55) {
          const midY = fn((prev.x + x) * 0.5);
          const lo = Math.min(prev.y, y);
          const hi = Math.max(prev.y, y);
          if (!Number.isFinite(midY) || midY < lo - ySpan * 0.2 || midY > hi + ySpan * 0.2) {
            shouldSplit = true;
          }
        }

        if (shouldSplit) {
          if (current.length >= 2) segments.push(current);
          current = [];
        }
      }

      current.push({ x, y });
    }

    if (current.length >= 2) segments.push(current);
    return { segments };
  });

  return {
    curves,
    xDomain: [xMin, xMax],
    yDomain,
    xTicks: niceTicks(xMin, xMax, 6),
    yTicks: niceTicks(yMin, yMax, 5),
  };
}

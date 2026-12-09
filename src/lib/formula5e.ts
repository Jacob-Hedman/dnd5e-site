// [[formulas]] in sheet text (features, talents, item notes, uses): "[[pb]] times per long rest",
// "[[max(1, cha)]] uses", "[[8 + pb + wis]]". Adapted from the 3.5 sheet's formulas (same syntax).
import type { Sheet, Derived } from './sheet5e';
import { ABILITIES, signed } from './sheet5e';

export type FVal = number | string;
const FUNCS: Record<string, (...a: FVal[]) => FVal> = {
  min: (...a) => Math.min(...a.map(Number)), max: (...a) => Math.max(...a.map(Number)),
  floor: (x) => Math.floor(Number(x)), ceil: (x) => Math.ceil(Number(x)), round: (x) => Math.round(Number(x)), abs: (x) => Math.abs(Number(x)),
  /** A signed number: +5, −2. */
  sgn: (x) => signed(Number(x)),
};

/** The values a formula can name: ability modifiers (str…cha), scores (strScore…), level, pb, each class's levels by name (wizard, blood_hunter). */
export function formulaVars(sh: Sheet, d: Derived): Record<string, number> {
  const v: Record<string, number> = {};
  for (const a of ABILITIES) {
    v[a] = d.mods[a];
    v[`${a}Score`] = d.scores[a];
  }
  Object.assign(v, { level: d.level, pb: d.pb, prof: d.pb, ac: d.ac.total, init: d.init, hp: d.hpMax, speed: d.speed, dc: d.casting[0]?.dc ?? 0, spellatk: d.casting[0]?.attack ?? 0 });
  for (const c of sh.classes) {
    const k = (c.name || '').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
    if (k) v[k] = (v[k] ?? 0) + c.levels;
  }
  return v;
}

/** One formula: numbers, names, + − × ÷ (also * and /), brackets and the functions above. */
export function evalExpr(expr: string, vars: Record<string, number>): FVal {
  const src = expr.replace(/[−–]/g, '-').replace(/×/g, '*').replace(/÷/g, '/');
  const toks = src.match(/\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),]|\S/g) ?? [];
  let i = 0;
  const peek = () => toks[i];
  const take = (t?: string) => {
    const x = toks[i++];
    if (t && x !== t) throw new Error(x == null ? `expected “${t}”` : `“${x}” where “${t}” was expected`);
    return x;
  };
  const num = (x: FVal) => {
    if (typeof x === 'number') return x;
    throw new Error(`“${x}” is text, not a number`);
  };
  const atom = (): FVal => {
    const t = take();
    if (t == null) throw new Error('the formula ends too soon');
    if (t === '(') { const v = sum(); take(')'); return v; }
    if (t === '-') return -num(atom());
    if (t === '+') return num(atom());
    if (/^\d/.test(t)) return Number(t);
    if (/^[A-Za-z_]/.test(t)) {
      if (peek() === '(') {
        const f = FUNCS[t.toLowerCase()];
        if (!f) throw new Error(`no function called “${t}”`);
        take('(');
        const args: FVal[] = [];
        if (peek() !== ')') for (;;) { args.push(sum()); if (peek() === ',') take(','); else break; }
        take(')');
        return f(...args);
      }
      if (t in vars) return vars[t];
      const k = Object.keys(vars).find((x) => x.toLowerCase() === t.toLowerCase());
      if (k) return vars[k];
      throw new Error(`no value called “${t}”`);
    }
    throw new Error(`“${t}” is not part of a formula`);
  };
  const product = (): FVal => {
    let v = atom();
    while (peek() === '*' || peek() === '/') {
      const op = take();
      const r = num(atom());
      v = op === '*' ? num(v) * r : num(v) / r;
    }
    return v;
  };
  const sum = (): FVal => {
    let v = product();
    while (peek() === '+' || peek() === '-') {
      const op = take();
      const r = num(product());
      v = op === '+' ? num(v) + r : num(v) - r;
    }
    return v;
  };
  const v = sum();
  if (i < toks.length) throw new Error(`“${toks[i]}” is left over`);
  return v;
}

/** Text with every [[formula]] worked out; a formula that cannot be read stays, with the reason. */
export function evalText(text: string, vars: Record<string, number>): string {
  return String(text).replace(/\[\[([^\]]*)\]\]/g, (all, expr: string) => {
    try {
      const v = evalExpr(expr, vars);
      return typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '∞') : v;
    } catch (e) {
      return `${all} (formula: ${(e as Error).message})`;
    }
  });
}
export const hasFormula = (t: string) => /\[\[[^\]]*\]\]/.test(t);

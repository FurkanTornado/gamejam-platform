import type { RubricCriterion } from './jury-types';

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const TEN = BigInt(10);
const HUNDRED = BigInt(100);

/**
 * Exact rational arithmetic using BigInt so criterion normalization,
 * weighted sums, averages, and tie-breaking are completely immune to
 * IEEE-754 floating-point rounding differences.
 */
export type Rational = {
  num: bigint;
  den: bigint;
};

function absBigInt(value: bigint): bigint {
  return value < ZERO ? -value : value;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = absBigInt(a);
  let y = absBigInt(b);
  while (y !== ZERO) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === ZERO ? ONE : x;
}

export function rational(num: bigint, den = ONE): Rational {
  if (den === ZERO) throw new Error('Division by zero in rational math');
  if (den < ZERO) {
    num = -num;
    den = -den;
  }
  if (num === ZERO) return { num: ZERO, den: ONE };
  const g = gcd(num, den);
  return { num: num / g, den: den / g };
}

export function decimalToRational(value: number | string): Rational {
  const raw = typeof value === 'string' ? value.trim() : value.toString();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid decimal value: ${raw}`);
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPart, fracPart = ''] = unsigned.split('.');
  const scale = TEN ** BigInt(fracPart.length);
  const digits = BigInt(intPart + fracPart);
  return rational(negative ? -digits : digits, scale);
}

export function addR(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function subR(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den - b.num * a.den, a.den * b.den);
}

export function mulR(a: Rational, b: Rational): Rational {
  return rational(a.num * b.num, a.den * b.den);
}

export function divR(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den, a.den * b.num);
}

export function cmpR(a: Rational, b: Rational): number {
  const left = a.num * b.den;
  const right = b.num * a.den;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Formats a rational to a fixed decimal string using round-half-up,
 * matching PostgreSQL numeric round(val, 2).
 */
export function rationalToFixed(r: Rational, decimals = 2): string {
  const negative = r.num < ZERO;
  const absNum = absBigInt(r.num);
  const scale = TEN ** BigInt(decimals);
  const scaled = absNum * scale;
  const quotient = scaled / r.den;
  const remainder = scaled % r.den;
  const rounded = remainder * TWO >= r.den ? quotient + ONE : quotient;
  const intPart = rounded / scale;
  const fracPart = (rounded % scale).toString().padStart(decimals, '0');
  const sign = negative && rounded !== ZERO ? '-' : '';
  return decimals > 0 ? `${sign}${intPart}.${fracPart}` : `${sign}${intPart}`;
}

export function scaleDecimalToHundredths(value: number | string): bigint | null {
  const raw = typeof value === 'string' ? value.trim() : String(value);
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPart, fracPart = ''] = unsigned.split('.');
  const digits = BigInt(intPart + fracPart.padEnd(2, '0'));
  return negative ? -digits : digits;
}

export type EvaluationScoreInput = {
  juryUserId: string;
  scores: Record<string, number | string>;
};

export type ComputedGameScore = {
  gameId: string;
  slug: string;
  finalScore: Rational;
  finalScoreFixed: string;
  criterionAverages: Record<string, Rational>;
  criterionAveragesFixed: Record<string, string>;
  evaluationCount: number;
  rank: number | null;
  tied: boolean;
};

/**
 * Computes exact normalized criterion scores (0–100), weighted totals,
 * per-criterion averages, and deterministic competition ranking.
 */
export function computeRankedScores(
  criteria: RubricCriterion[],
  games: Array<{ gameId: string; slug: string; evaluations: EvaluationScoreInput[] }>,
): { ranked: ComputedGameScore[]; unrankedGameIds: string[] } {
  const weightOrder = [...criteria].sort((a, b) => {
    const wa = decimalToRational(a.weight);
    const wb = decimalToRational(b.weight);
    const cmp = cmpR(wb, wa);
    if (cmp !== 0) return cmp;
    return a.key.localeCompare(b.key);
  });

  const computed: ComputedGameScore[] = [];
  const unrankedGameIds: string[] = [];

  for (const game of games) {
    if (game.evaluations.length === 0) {
      unrankedGameIds.push(game.gameId);
      continue;
    }

    const criterionSums = new Map<string, Rational>();
    for (const criterion of criteria) {
      criterionSums.set(criterion.key, rational(ZERO));
    }

    let totalSum = rational(ZERO);

    for (const evaluation of game.evaluations) {
      let evalTotal = rational(ZERO);
      for (const criterion of criteria) {
        const rawScore = evaluation.scores[criterion.key];
        const minR = decimalToRational(criterion.minScore);
        const maxR = decimalToRational(criterion.maxScore);
        const scoreR = decimalToRational(rawScore);
        const rangeR = subR(maxR, minR);
        const normalized = divR(mulR(subR(scoreR, minR), rational(HUNDRED)), rangeR);
        const weightR = decimalToRational(criterion.weight);
        evalTotal = addR(evalTotal, divR(mulR(normalized, weightR), rational(HUNDRED)));
        criterionSums.set(criterion.key, addR(criterionSums.get(criterion.key)!, normalized));
      }
      totalSum = addR(totalSum, evalTotal);
    }

    const countR = rational(BigInt(game.evaluations.length));
    const finalScore = divR(totalSum, countR);
    const criterionAverages: Record<string, Rational> = {};
    const criterionAveragesFixed: Record<string, string> = {};
    for (const criterion of criteria) {
      const avg = divR(criterionSums.get(criterion.key)!, countR);
      criterionAverages[criterion.key] = avg;
      criterionAveragesFixed[criterion.key] = rationalToFixed(avg, 2);
    }

    computed.push({
      gameId: game.gameId,
      slug: game.slug,
      finalScore,
      finalScoreFixed: rationalToFixed(finalScore, 2),
      criterionAverages,
      criterionAveragesFixed,
      evaluationCount: game.evaluations.length,
      rank: null,
      tied: false,
    });
  }

  const compareGames = (a: ComputedGameScore, b: ComputedGameScore): number => {
    const scoreCmp = cmpR(b.finalScore, a.finalScore);
    if (scoreCmp !== 0) return scoreCmp;
    for (const criterion of weightOrder) {
      const avgCmp = cmpR(b.criterionAverages[criterion.key], a.criterionAverages[criterion.key]);
      if (avgCmp !== 0) return avgCmp;
    }
    return 0;
  };

  computed.sort((a, b) => {
    const tie = compareGames(a, b);
    if (tie !== 0) return tie;
    return a.slug.localeCompare(b.slug);
  });

  for (let i = 0; i < computed.length; i += 1) {
    if (i === 0) {
      computed[i].rank = 1;
    } else if (compareGames(computed[i - 1], computed[i]) === 0) {
      computed[i].rank = computed[i - 1].rank;
    } else {
      computed[i].rank = i + 1;
    }
  }

  const rankCounts = new Map<number, number>();
  for (const item of computed) {
    if (item.rank !== null) {
      rankCounts.set(item.rank, (rankCounts.get(item.rank) ?? 0) + 1);
    }
  }
  for (const item of computed) {
    item.tied = item.rank !== null && (rankCounts.get(item.rank) ?? 0) > 1;
  }

  return { ranked: computed, unrankedGameIds };
}

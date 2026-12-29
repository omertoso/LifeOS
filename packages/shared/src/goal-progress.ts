export function quantizeGoalValue(value: number, precision = 0): number {
  const scale = 10 ** precision;
  return Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * scale) / scale;
}

export function goalFraction(current: number, target: number, baseline?: number | null): number {
  const ratio = baseline != null && baseline > target
    ? (baseline - current) / (baseline - target)
    : target > 0 ? current / target : 0;
  return Math.max(0, Math.min(1, ratio));
}

export function goalReached(current: number, target: number, baseline?: number | null): boolean {
  return baseline == null ? current >= target : current <= target;
}

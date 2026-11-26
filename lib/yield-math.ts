/** Conditional return if an Outcome pays $1. All rates here are DECIMALS.
 * No probability estimate, fees, or rewards are silently included.
 */
export function conditionalRoi(price: number): number | null {
  if (!Number.isFinite(price) || price <= 0 || price > 1) return null;
  return (1 - price) / price;
}
export function aprFromRoi(roi: number | null, days: number): number | null {
  if (roi === null || !Number.isFinite(roi) || !Number.isFinite(days) || days <= 0) return null;
  const value = roi * 365 / days;
  return Number.isFinite(value) ? value : null;
}
export function apyFromRoi(roi: number | null, days: number): number | null {
  if (roi === null || !Number.isFinite(roi) || roi <= -1 || !Number.isFinite(days) || days <= 0) return null;
  const value = Math.pow(1 + roi, 365 / days) - 1;
  return Number.isFinite(value) ? value : null;
}
export function conditionalApr(price: number, days: number): number | null {
  return aprFromRoi(conditionalRoi(price), days);
}
export function conditionalApy(price: number, days: number): number | null {
  return apyFromRoi(conditionalRoi(price), days);
}
export function priceForApr(apr: number, days: number): number | null {
  if (!Number.isFinite(apr) || apr < 0 || !Number.isFinite(days) || days <= 0) return null;
  const price = 1 / (1 + apr * days / 365);
  return price > 0 && price <= 1 ? price : null;
}
export function priceForApy(apy: number, days: number): number | null {
  if (!Number.isFinite(apy) || apy < 0 || !Number.isFinite(days) || days <= 0) return null;
  const price = Math.pow(1 + apy, -days / 365);
  return price > 0 && price <= 1 ? price : null;
}
export function conditionalRemainingProfit(shares: number, price: number): number | null {
  return Number.isFinite(shares) && shares >= 0 && Number.isFinite(price) && price >= 0 && price <= 1
    ? shares * (1 - price) : null;
}

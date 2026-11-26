import { conditionalApy, priceForApy } from "../yield-math";

export function yearsUntil(endTime: string, now = new Date()): number {
  const endMs = new Date(endTime).getTime();
  if (!Number.isFinite(endMs)) throw new Error(`Invalid endTime: ${endTime}`);
  return (endMs - now.getTime()) / (365 * 24 * 60 * 60 * 1000);
}

export function priceForTargetApy(targetApy: number, endTime: string, now = new Date()): number {
  const years = yearsUntil(endTime, now);
  if (years <= 0) throw new Error("market maturity has already passed");
  const price=priceForApy(targetApy,years*365);
  if(price===null)throw new Error("invalid target APY");
  return price;
}

export function apyForPrice(price: number, endTime: string, now = new Date()): number {
  const years = yearsUntil(endTime, now);
  if (years <= 0) throw new Error("market maturity has already passed");
  const apy=conditionalApy(price,years*365);
  if(apy===null)throw new Error("invalid conditional APY");
  return apy;
}

export function floorToTick(value: number, tick: number): number {
  const decimals = Math.max(0, (tick.toString().split(".")[1] ?? "").length);
  return Number((Math.floor((value + 1e-12) / tick) * tick).toFixed(decimals));
}

export function ceilToTick(value: number, tick: number): number {
  const decimals = Math.max(0, (tick.toString().split(".")[1] ?? "").length);
  return Number((Math.ceil((value - 1e-12) / tick) * tick).toFixed(decimals));
}

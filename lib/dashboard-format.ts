export function formatPercent(value:number|null|undefined,digits=1):string {
  return typeof value==="number"&&Number.isFinite(value)?(value*100).toFixed(digits)+"%":"—";
}
export function formatNumber(value:number|null|undefined,digits=2):string {
  return typeof value==="number"&&Number.isFinite(value)?value.toLocaleString("en-US",{minimumFractionDigits:digits,maximumFractionDigits:digits}):"—";
}
export function formatUsd(value:number|null|undefined):string {
  return typeof value==="number"&&Number.isFinite(value)?"$"+formatNumber(value):"—";
}
export function shortenAddress(address:string):string {
  return address.length>12?address.slice(0,6)+"..."+address.slice(-4):address;
}

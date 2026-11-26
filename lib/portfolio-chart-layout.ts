/** Match the SVG viewBox to CSS pixel dimensions so mobile text stays readable. */
export function getPortfolioChartViewport(width = 800, height = 280) {
  const w = Number.isFinite(width) && width > 0 ? Math.max(240, Math.round(width)) : 800;
  const h = Number.isFinite(height) && height > 0 ? Math.max(160, Math.round(height)) : 280;
  const compact = w < 600;
  return {width:w,height:h,compact,padding:{top:14,right:compact?12:20,bottom:30,left:compact?74:104}};
}
export function formatPortfolioAxisMoney(value:number,compact:boolean):string {
  return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",
    ...(compact&&Math.abs(value)>=1000?{notation:"compact" as const,maximumFractionDigits:3}:{maximumFractionDigits:2})
  }).format(value);
}

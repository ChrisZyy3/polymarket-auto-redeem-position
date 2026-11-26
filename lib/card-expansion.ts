/** Presentation preferences only. Never use a card's visibility for permissions or trade state. */
export const cardExpansionKey=(id:string)=>"poly:dashboard:card:v1:"+id;
type ReadStore=Pick<Storage,"getItem">;
type WriteStore=Pick<Storage,"setItem">;
export function readCardExpansion(store:ReadStore,id:string,fallback:boolean):boolean {
 try {
  const raw=store.getItem(cardExpansionKey(id));
  return raw==="open"?true:raw==="closed"?false:fallback;
 } catch { return fallback; }
}
export function writeCardExpansion(store:WriteStore,id:string,expanded:boolean):void {
 try {store.setItem(cardExpansionKey(id),expanded?"open":"closed");}catch{/* Optional local preference. */}
}

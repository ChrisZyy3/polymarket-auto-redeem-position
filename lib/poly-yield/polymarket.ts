import {isOrderBook,type OrderBook} from "./types";
import {readPublicJson,PublicApiError} from "../public-api-reader";
const HOST="https://clob.polymarket.com",PATH="/book";
export const ORDER_BOOK_TIMEOUT_MS=10000;
export type OrderBookErrorKind="timeout"|"network"|"http"|"invalid-response";
export interface GetOrderBookOptions {timeoutMs?:number;}
export class OrderBookRequestError extends Error{
 readonly endpoint=HOST+PATH;readonly status?:number;readonly causeMessage?:string;
 constructor(readonly kind:OrderBookErrorKind,message:string,options:{status?:number;causeMessage?:string}={}){
  super(message);this.name="OrderBookRequestError";this.status=options.status;this.causeMessage=options.causeMessage;
 }
}
export async function getOrderBook(tokenId:string,options:GetOrderBookOptions={}):Promise<OrderBook>{
 const url=new URL(PATH,HOST);url.searchParams.set("token_id",tokenId);
 const timeoutMs=options.timeoutMs??ORDER_BOOK_TIMEOUT_MS;
 try{
  const result=await readPublicJson("book",url,{timeoutMs});
  if(!isOrderBook(result.data))throw new OrderBookRequestError("invalid-response","book response had an invalid order-book shape");
  const raw=result.data as OrderBook&{asset_id?:unknown};
  if(raw.asset_id!==tokenId)throw new OrderBookRequestError("invalid-response","book response asset did not match requested token");
  if([...raw.bids,...raw.asks].some(level=>!level||typeof level.price!=="string"||typeof level.size!=="string"||!Number.isFinite(Number(level.price))||Number(level.price)<=0||Number(level.price)>=1||!Number.isFinite(Number(level.size))||Number(level.size)<=0))throw new OrderBookRequestError("invalid-response","book response contained invalid price levels");
  return result.data;
 }catch(e){
  if(e instanceof OrderBookRequestError)throw e;
  if(e instanceof PublicApiError){
   if(e.kind==="timeout")throw new OrderBookRequestError("timeout","book request timed out after "+timeoutMs+"ms");
   if(e.kind==="invalid-response")throw new OrderBookRequestError("invalid-response","book response was not valid JSON");
   if(e.status!==null)throw new OrderBookRequestError("http","book request failed with HTTP "+e.status,{status:e.status});
   throw new OrderBookRequestError("network","book request failed before receiving a response",{causeMessage:e.safeCode??undefined});
  }
  throw new OrderBookRequestError("network","book request failed before receiving a response");
 }
}

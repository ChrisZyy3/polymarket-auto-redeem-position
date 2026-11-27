import {NextResponse} from "next/server";
import {publicApiHealth} from "@/lib/public-api-reader";
export const runtime="nodejs";
export const dynamic="force-dynamic";
/** Passive diagnostic only: zero upstream reads. Instances may be isolated. */
export function GET(){return NextResponse.json(publicApiHealth(),{headers:{"Cache-Control":"no-store, max-age=0"}});}

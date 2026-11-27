import type {MaturitySnapshot} from "./portfolio-maturity";
import type {NativePnlSeries} from "./native-pnl";
export type MaturityResponse={address:string;portfolio:MaturitySnapshot|null;pnl:NativePnlSeries|null;retryAfterMs?:number;rateLimited?:boolean;issues:("positions_unavailable"|"cash_unavailable"|"pnl_unavailable")[]};

import {parsePortfolioAddresses} from "./portfolio-addresses";
// These are the three public wallet addresses already present in this repo's daily history.
// Do not derive the set from one day's successful captures; a failed account must not vanish.
const DEFAULT_TRACKED=["0x24816c037cdc2c9bd979e69d777541cf560a9b79","0x9f7eb5bc88342f01d18754be0439fad79ec282ce","0x052f4191cd324a348835a846d34df5b0061e53fb"];
export function trackedPortfolioAccounts(configured=process.env.PUBLIC_TRACKED_PORTFOLIO_ADDRESSES):string[]{
 const accounts=configured?.trim()?parsePortfolioAddresses(configured):[...DEFAULT_TRACKED];
 if(accounts.length>10)throw new Error("At most 10 tracked accounts supported");
 return accounts;
}

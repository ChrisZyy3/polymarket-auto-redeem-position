import { isValidEvmAddress } from "./polymarket";
import {readPublicJson,PublicApiError} from "./public-api-reader";

export type ProfileLookup =
  | { status: "found"; proxyWallet: string; name: string | null }
  | { status: "not_found" | "unavailable" | "invalid_profile"; proxyWallet: null; name: null };

export async function lookupWalletProfile(signer: string, fetcher?:typeof fetch): Promise<ProfileLookup> {
  const fail = (status: "not_found" | "unavailable" | "invalid_profile"): ProfileLookup => ({ status, proxyWallet: null, name: null });
  try {
    const url = new URL("https://gamma-api.polymarket.com/public-profile");
    url.searchParams.set("address", signer);
    const {data:profile}=await readPublicJson("profile",url,{fetcher,timeoutMs:10000});
    if (!profile || typeof profile !== "object") return fail("invalid_profile");
    const record = profile as Record<string, unknown>;
    if (typeof record.proxyWallet !== "string" || !isValidEvmAddress(record.proxyWallet) || /^0x0{40}$/i.test(record.proxyWallet)) return fail("invalid_profile");
    const name = typeof record.name === "string" && record.name.trim() ? record.name.trim().slice(0, 120) : null;
    return { status: "found", proxyWallet: record.proxyWallet, name };
  } catch(e) {
    return fail(e instanceof PublicApiError&&e.status===404?"not_found":"unavailable");
  }
}

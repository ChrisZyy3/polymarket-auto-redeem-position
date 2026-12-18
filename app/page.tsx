"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Info,
  Loader2,
  Search,
  Wallet,
  DollarSign,
  TrendingUp,
  Percent,
  Activity,
  AlertTriangle,
  X,
  Zap,
  CalendarClock,
  Database,
  Languages,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from "lucide-react";
import { MarketTitle } from "@/app/components/market-title";
import { ThemeSwitch } from "@/app/components/theme-switch";
import { useConnection } from "wagmi";
import { BrowserClobPanel } from "@/app/components/browser-clob-panel";
import { SellPlanRow, getSellWorkspaceNumbers } from "@/app/components/sell-plan-row";
import type { ClobOrder } from "@/lib/browser-clob";
import type { SellReviewRequest } from "@/app/components/manual-sell-review";
import { WalletConnectPanel } from "@/app/components/wallet-connect-panel";
import { CardToggle } from "@/app/components/card-toggle";
import { CollapsibleCard, useCardExpanded } from "@/app/components/collapsible-card";
import { PortfolioHistoryChart } from "@/app/components/portfolio-history-chart";
import { CashFlowDetails } from "@/app/components/cash-flow-details";
import { calculateDailyPriceChange, type DailyPositionPoint } from "@/lib/position-change";
import type { PortfolioHistoryMetrics, PortfolioSnapshot } from "@/lib/portfolio-history";
import { shanghaiCalendarDay } from "@/lib/position-change";
import { formatMarketPercentForTick } from "@/lib/price-format";
import { buildTargetAprPlan, type PositionQuote } from "@/lib/position-quote";
import {
  BUY_TARGET_APR_STORAGE_KEY, DEFAULT_BUY_TARGET_APR, SELL_TARGET_APR_STORAGE_KEY,
  resolveSellTargetAprInput, holdDecisionForPosition,
} from "@/lib/position-apr-strategy";
import type { EnrichedPosition } from "@/lib/types";
import { formatNumber,formatPercent,formatUsd,shortenAddress,historyPeriodDisplay } from "@/lib/dashboard-format";
import { filterPortfolioPositions,type PositionFilter,type PortfolioResponse as ApiResponse } from "@/lib/portfolio-intelligence";
import { SummaryCard } from "@/app/components/summary-card";
import { PositionFilters } from "@/app/components/position-filters";
import { PortfolioRiskPanel } from "@/app/components/portfolio-risk-panel";
import { fetchDashboardPortfolio,portfolioErrorMessage } from "@/lib/dashboard-data";
import type { PositionMarketActivity } from "@/lib/position-market-activity";

// Structure definition for Dashboard statistics summary
// 看板统计汇总结构接口定义
interface HistoryResponse {
  snapshots: PortfolioSnapshot[];
  metrics: PortfolioHistoryMetrics;
}

interface DailyPositionResponse {
  status: "ok" | "missing" | "unavailable";
  baselineDate: string;
  expectedDate: string;
  referenceKind: "yesterday" | "recent" | null;
  recordedAt: string | null;
  positions: DailyPositionPoint[];
}

interface PositionQuoteResponse {
  ok: boolean;
  quote?: PositionQuote;
  error?: string;
}

interface QuoteState {
  status: "loading" | "ready" | "error";
  thresholdAprPercent: number;
  quote?: PositionQuote;
  error?: string;
  fetchedAt?: number;
}

type Language = "zh" | "en";

const LANGUAGE_KEY = "polymarket-dashboard-language";

// LocalStorage Keys for state persistence
// 本地状态存储字段常量定义
const HISTORY_KEY = "polymarket-dashboard-address-history";
const MAX_HISTORY = 8;

const HOLD_APR_THRESHOLD_KEY = "polymarket-dashboard-hold-apr-threshold";
const AUTO_SELL_POLL_MS = 5 * 60 * 1000;
const DEFAULT_HOLD_APR_THRESHOLD = 10; // Default 10% APR alert threshold / 默认 8% 的 APR 预警阈值
const TARGET_APR_BY_ASSET_KEY = SELL_TARGET_APR_STORAGE_KEY;
const DUST_POSITION_VALUE_USD = 1;

function parseTargetAprInput(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function serializeTargetAprInputs(inputs: Record<string, string>): string {
  const validEntries = Object.entries(inputs).flatMap(([asset, value]) => {
    const parsed = parseTargetAprInput(value);
    return parsed === null ? [] : [[asset, parsed] as const];
  });
  return JSON.stringify(Object.fromEntries(validEntries));
}

/**
 * Shorten hex addresses to improve visual presentation
 * 缩短显示以太坊钱包地址以优化视觉排版 (例: 0x1234...5678)
 */
function formatSignedChange(value: number, decimals: number): string {
  const magnitude = Math.abs(value) < 1e-10 ? 0 : value;
  return `${magnitude > 0 ? "+" : magnitude < 0 ? "−" : ""}${Math.abs(magnitude).toFixed(decimals)}`;
}

function formatShanghaiReference(value: string, language: Language): string {
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return "—";
  return time.toLocaleString(language === "en" ? "en-US" : "zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

function formatMoneyCompact(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(value: string, language: Language): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(language === "en" ? "en-US" : "zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatSettlementDate(value: string | null | undefined, language: Language): string {
  if (typeof value !== "string" || !value.trim()) return "—";
  const trimmedValue = value.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedValue);
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(trimmedValue);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(language === "en" ? "en-US" : "zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function calculateHoldingReturn(position: EnrichedPosition): number | null {
  if (!Number.isFinite(position.cashPnl) || !Number.isFinite(position.initialValue) || position.initialValue <= 0) {
    return null;
  }
  return position.cashPnl / position.initialValue;
}

function getMarketUrl(position: EnrichedPosition): string | null {
  const slug = position.eventSlug || position.slug;
  return slug ? `https://polymarket.com/event/${encodeURIComponent(slug)}` : null;
}

function getPositionKey(position: EnrichedPosition): string {
  return `${position.conditionId}:${position.asset}`;
}

/**
 * Polymarket Position Analysis Dashboard Entry Component
 * Polymarket 自动仓位与收益监控系统前端主界面
 */
export default function Home() {
  const [address, setAddress] = useState("");
  const { address: signerAddress, isConnected } = useConnection();
  const [profileStatus, setProfileStatus] = useState<"idle" | "loading" | "found" | "not_found" | "unavailable" | "invalid_profile">("idle");
  const [profileAddress, setProfileAddress] = useState<string | null>(null);
  const profileRequestVersion = useRef(0);
  const previousSigner = useRef<string | null>(null);
  const [data, setData] = useState<ApiResponse | null>(null);
  const [marketActivity, setMarketActivity] = useState<Record<string, PositionMarketActivity>>({});
  const [loadedPortfolioAddress,setLoadedPortfolioAddress]=useState<string|null>(null);
  const [portfolioHistory, setPortfolioHistory] = useState<HistoryResponse | null>(null);
  const [dailyPositionHistory, setDailyPositionHistory] = useState<DailyPositionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [positionSearch,setPositionSearch]=useState("");
  const [positionFilter,setPositionFilter]=useState<PositionFilter>("all");
  const [history, setHistory] = useState<string[]>([]);
  const [holdAprThreshold, setHoldAprThreshold] = useState(DEFAULT_HOLD_APR_THRESHOLD);
  const [language, setLanguage] = useState<Language>("zh");
  const [positionsExpanded, setPositionsExpanded] = useCardExpanded("portfolio.positions");
  const [tradeMode,setTradeMode]=useState<'yield'|'sell'>('yield');
  const [sellSelected,setSellSelected]=useState<string[]>([]);
  const [sellQuotesRefreshing,setSellQuotesRefreshing]=useState(false);
  const [sellQuantities,setSellQuantities]=useState<Record<string,string>>({});
  const [clobSnapshot,setClobSnapshot]=useState<{orders:ClobOrder[]|null;ready:boolean;observedAt?:number}>({orders:null,ready:false});
  const [reviewRequest,setReviewRequest]=useState<SellReviewRequest>(null);
  const [orderCenterRequest,setOrderCenterRequest]=useState<{serial:number;asset?:string}|null>(null);
  const workspaceSerial=useRef(0);
  const [expandedPositionKey, setExpandedPositionKey] = useState<string | null>(null);
  const [quoteStates, setQuoteStates] = useState<Record<string, QuoteState>>({});
  const [targetAprInputs, setTargetAprInputs] = useState<Record<string, string>>({});
  const [buyTargetAprInputs, setBuyTargetAprInputs] = useState<Record<string, string>>({});
  const quoteRequestVersion = useRef(0);
  const quoteByAssetVersion = useRef<Record<string,number>>({});
  const queryRequestVersion = useRef(0);
  const queryController=useRef<AbortController|null>(null);
  const quoteControllers=useRef<Record<string,AbortController>>({});
  const isEnglish = language === "en";
  const [tableDensity, setTableDensity] = useState<"comfortable"|"compact">("comfortable");
  useEffect(() => { try { if(localStorage.getItem("poly:dashboard:density:v1")==="compact") setTableDensity("compact"); } catch {} }, []);
  function changeTableDensity(next:"comfortable"|"compact") { setTableDensity(next); try {localStorage.setItem("poly:dashboard:density:v1",next);} catch {} }
  useEffect(()=>{
    setSellSelected([]);setSellQuantities({});
    setClobSnapshot({orders:null,ready:false});setReviewRequest(null);setOrderCenterRequest(null);
  },[address,profileAddress,signerAddress]);
  function beginReview(mode:'single'|'batch',asset?:string){
    setReviewRequest({serial:++workspaceSerial.current,mode,asset});
  }
  function openOrderCenter(asset?:string){
    setOrderCenterRequest({serial:++workspaceSerial.current,asset});
  }
  async function refreshSellPlanningQuotes(){
    if(sellQuotesRefreshing)return;
    setSellQuotesRefreshing(true);
    try{
      // Reuse the existing quote API/cache. Serial reads avoid an unnecessary burst.
      const assets=new Set(sellSelected);
      const targets=positions.filter(p=>!p.redeemable&&(assets.size===0||assets.has(p.asset)));
      const version=quoteRequestVersion.current;
      for(const position of targets){if(version!==quoteRequestVersion.current)break;await loadPositionQuote(position,holdAprThreshold,true);}
    }finally{setSellQuotesRefreshing(false);}
  }

  // Initialize state configurations from localstorage and URL params on mount
  // 组件挂载时从浏览器 LocalStorage 和 URL 参数中初始化用户参数
  useEffect(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (raw) setHistory(JSON.parse(raw));
      const storedLanguage = localStorage.getItem(LANGUAGE_KEY);
      if (storedLanguage === "zh" || storedLanguage === "en") setLanguage(storedLanguage);
      const storedTargetApr = localStorage.getItem(TARGET_APR_BY_ASSET_KEY);
      if (storedTargetApr) {
        const parsed = JSON.parse(storedTargetApr) as unknown;
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          const entries = Object.entries(parsed).flatMap(([asset, value]) =>
            typeof value === "number" && Number.isFinite(value) && value >= 0
              ? [[asset, String(value)] as const]
              : [],
          );
          setTargetAprInputs(Object.fromEntries(entries));
        }
      }
      const storedBuyTargetApr = localStorage.getItem(BUY_TARGET_APR_STORAGE_KEY);
      if (storedBuyTargetApr) {
        const parsedBuy = JSON.parse(storedBuyTargetApr) as unknown;
        if (typeof parsedBuy === "object" && parsedBuy !== null && !Array.isArray(parsedBuy)) {
          const entries = Object.entries(parsedBuy).flatMap(([asset, value]) =>
            typeof value === "number" && Number.isFinite(value) && value >= 0
              ? [[asset, String(value)] as const] : [],
          );
          setBuyTargetAprInputs(Object.fromEntries(entries));
        }
      }
    } catch {
      // Ignore invalid localStorage access / 忽略无法访问 localStorage 的异常情况
    }

    const params = new URLSearchParams(window.location.search);

    // Read or set Default hold APR threshold
    // 获取继续持有 APR 警告门槛配置值
    let threshold = DEFAULT_HOLD_APR_THRESHOLD;
    const thresholdParam = params.get("holdAprThreshold");
    if (thresholdParam !== null && thresholdParam !== "" && Number.isFinite(Number(thresholdParam)) && Number(thresholdParam)>=0) {
      threshold = Number(thresholdParam);
    } else {
      try {
        const stored = localStorage.getItem(HOLD_APR_THRESHOLD_KEY);
        if (stored !== null && stored.trim()!=="" && Number.isFinite(Number(stored)) && Number(stored)>=0) {
          threshold = Number(stored);
        }
      } catch {
        // Ignore errors / 忽略异常
      }
    }
    setHoldAprThreshold(threshold);

    // Sync state params back to URL context
    // 将解析出的预警阈值实时反馈回浏览器 URL 的 query params
    const url = new URL(window.location.href);
    url.searchParams.set("holdAprThreshold", String(threshold));
    window.history.replaceState(null, "", url);

    // Auto trigger search if a valid wallet address is found in URL query
    // 若 URL 查询参数中预置了合法的 EVM 地址，直接触发查询流
    const addr = params.get("address")?.trim();
    if (addr && /^0x[a-fA-F0-9]{40}$/.test(addr)) {
      setAddress(addr);
      void runQuery(addr,threshold);
    }
    return()=>{queryRequestVersion.current++;queryController.current?.abort();abortQuotes();};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.lang = isEnglish ? "en" : "zh-CN";
  }, [isEnglish]);

  // Resolve only a connected signer. A profile lookup is not proof of signing authority.
  useEffect(() => {
    const signer = isConnected && signerAddress ? signerAddress.toLowerCase() : null;
    if (previousSigner.current === signer) return;
    const previous = previousSigner.current;
    previousSigner.current = signer;
    const version = ++profileRequestVersion.current;
    // Invalidate previous portfolio and quote requests when the connected account changes.
    if (signer || previous) {
      invalidatePortfolio();
      setAddress(""); setProfileAddress(null);
      const url = new URL(window.location.href);
      url.searchParams.delete("address");
      window.history.replaceState(null, "", url);
    }
    if (!signer) { setProfileStatus("idle"); return; }
    const controller = new AbortController();
    setProfileStatus("loading");
    void (async () => {
      try {
        const response = await fetch(`/api/wallet-profile?address=${encodeURIComponent(signer)}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (version !== profileRequestVersion.current) return;
        if (result.status === "found" && typeof result.proxyWallet === "string" && /^0x[a-fA-F0-9]{40}$/.test(result.proxyWallet)) {
          setProfileAddress(result.proxyWallet); setProfileStatus("found");
          setAddress(result.proxyWallet);
          void runQuery(result.proxyWallet);
        } else {
          setProfileStatus(result.status === "not_found" || result.status === "invalid_profile" ? result.status : "unavailable");
        }
      } catch {
        if (version === profileRequestVersion.current && !controller.signal.aborted) setProfileStatus("unavailable");
      }
    })();
    return () => controller.abort();
    // Run on signer changes only; request version guards stale async responses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, signerAddress]);


  function changeLanguage(nextLanguage: Language) {
    setLanguage(nextLanguage);
    try {
      localStorage.setItem(LANGUAGE_KEY, nextLanguage);
    } catch {
      // Ignore unavailable localStorage.
    }
  }

  // Update threshold value and write to localStorage
  // 处理持有 APR 阈值的修改事件，并持久化写入 LocalStorage 与 URL 参数
  function handleThresholdChange(e: React.ChangeEvent<HTMLInputElement>) {
    const value = Number(e.target.value);
    if (!Number.isFinite(value)||value<0) return;
    setHoldAprThreshold(value);
    abortQuotes();
    setExpandedPositionKey(null);
    setQuoteStates({});
    try {
      localStorage.setItem(HOLD_APR_THRESHOLD_KEY, String(value));
    } catch {
      // Ignore errors / 忽略异常
    }
    const url = new URL(window.location.href);
    url.searchParams.set("holdAprThreshold", String(value));
    window.history.replaceState(null, "", url);
  }

  // Memoize positions from state payload
  // 缓存提取并解析的仓位数组
  const positions = useMemo(() => data?.positions ?? [], [data]);
  // Independent, bounded reads keep optional market data from delaying the portfolio.
  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    setMarketActivity({});
    const targets = [...new Map(positions.filter(p => !p.redeemable && /^\d{1,100}$/.test(p.asset) && /^0x[0-9a-f]{64}$/i.test(p.conditionId))
      .map(p => [getPositionKey(p), p] as const)).values()];
    async function refresh() {
      if (running || controller.signal.aborted || document.visibilityState === "hidden") return;
      running = true;
      let index = 0;
      const worker = async () => {
        while (index < targets.length && !controller.signal.aborted) {
          const position = targets[index++];
          const key = getPositionKey(position);
          try {
            const params = new URLSearchParams({ tokenId: position.asset, conditionId: position.conditionId });
            const response = await fetch(`/api/position-market-activity?${params}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) });
            if (!response.ok) throw new Error("activity unavailable");
            const activity = await response.json() as PositionMarketActivity;
            if (!controller.signal.aborted) setMarketActivity(previous => ({ ...previous, [key]: activity }));
          } catch {
            if (!controller.signal.aborted) setMarketActivity(previous => { const next = { ...previous }; delete next[key]; return next; });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
      running = false;
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [positions]);
  const filteredPositions=useMemo(()=>tradeMode==="yield"?filterPortfolioPositions(positions,positionSearch,positionFilter,holdAprThreshold):positions,[positions,positionSearch,positionFilter,holdAprThreshold,tradeMode]);
  const previousTokenPrices = useMemo(
    () => new Map(dailyPositionHistory?.status === "ok"
      ? dailyPositionHistory.positions.map(item => [item.tokenId, item] as const)
      : []),
    [dailyPositionHistory],
  );
  const hasReferencePrices = dailyPositionHistory?.status === "ok";
  const hasRecentReference = hasReferencePrices && dailyPositionHistory?.referenceKind === "recent";
  const referenceDateLabel = hasRecentReference
    ? dailyPositionHistory.baselineDate.slice(5).replace("-", "/") : null;
  const lowAprCount = useMemo(() => positions.filter(position =>
    position.holdApr !== null && Number.isFinite(position.holdApr) &&
    position.holdApr * 100 <= holdAprThreshold
  ).length, [positions, holdAprThreshold]);
  const totalAssetValue = data?.summary.totalBalance ?? null;
  const cashBalanceUnavailable = data !== null && (data.summary.balanceStatus === "unavailable" || !Number.isFinite(data.summary.availableBalance));
  const marketValues = useMemo(() => new Map((data?.summary.marketExposures??[]).map(item=>[item.key,item.value])),[data]);

  async function loadPositionQuote(
    position: EnrichedPosition,
    thresholdApr = holdAprThreshold,
    force = false,
  ) {
    const key = getPositionKey(position);
    const existing = quoteStates[key];
    if (
      !force &&
      existing &&
      existing.thresholdAprPercent === thresholdApr &&
      (existing.status === "loading" || existing.status === "ready")
    ) return;

    const requestVersion=quoteRequestVersion.current;
    quoteControllers.current[key]?.abort();
    const controller=new AbortController();quoteControllers.current[key]=controller;
    const assetVersion=(quoteByAssetVersion.current[key]??0)+1;
    quoteByAssetVersion.current[key]=assetVersion;

    setQuoteStates((previous) => ({
      ...previous,
      [key]: { status: "loading", thresholdAprPercent: thresholdApr },
    }));

    try {
      const params = new URLSearchParams({
        tokenId: position.asset,
        currentPrice: String(position.curPrice),
        thresholdApr: String(thresholdApr),
      });
      if (position.endDate) params.set("endDate", position.endDate);

      const response = await fetch(`/api/position-quote?${params.toString()}`, { cache: "no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]) });
      const payload = (await response.json()) as PositionQuoteResponse;
      if (!response.ok || !payload.ok || !payload.quote) {
        throw new Error(payload.error || (isEnglish ? "Quote request failed" : "获取仓位报价失败"));
      }

      setQuoteStates((previous) => {
        if (requestVersion !== quoteRequestVersion.current || assetVersion !== quoteByAssetVersion.current[key]) return previous;
        return {
          ...previous,
          [key]: { status: "ready", thresholdAprPercent: thresholdApr, quote: payload.quote, fetchedAt: Date.now() },
        };
      });
    } catch (err) {
      setQuoteStates((previous) => {
        if (requestVersion !== quoteRequestVersion.current || assetVersion !== quoteByAssetVersion.current[key]) return previous;
        return {
          ...previous,
          [key]: {
            status: "error",
            thresholdAprPercent: thresholdApr,
            error: err instanceof Error ? err.message : isEnglish ? "Unexpected quote error" : "获取报价时发生未知错误",
          },
        };
      });
    }finally{if(quoteControllers.current[key]===controller)delete quoteControllers.current[key];}
  }

  // Only the visible open position quote is refreshed; no extra wallet API polling.
  useEffect(() => {
    if (!positionsExpanded||!expandedPositionKey) return;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      const p = positions.find(item => getPositionKey(item) === expandedPositionKey);
      if (p && !p.redeemable) void loadPositionQuote(p, holdAprThreshold, true);
    };
    const timer = window.setInterval(refresh, AUTO_SELL_POLL_MS);
    return () => window.clearInterval(timer);
    // Changes to the expanded position reset its five-minute refresh schedule.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionsExpanded,expandedPositionKey, positions, holdAprThreshold]);

  function handleTargetAprChange(asset: string, value: string) {
    if (value && !/^\d*(?:\.\d*)?$/.test(value)) return;
    // Keep an intentionally blank in-progress input as blank. Otherwise
    // the 12% default reappears instantly and makes editing impossible.
    const nextInputs = { ...targetAprInputs, [asset]: value };
    setTargetAprInputs(nextInputs);
    try {
      localStorage.setItem(TARGET_APR_BY_ASSET_KEY, serializeTargetAprInputs(nextInputs));
    } catch {
      // Ignore unavailable localStorage.
    }
  }

  function resetSellTargetApr(asset: string) {
    const nextInputs = { ...targetAprInputs };
    delete nextInputs[asset];
    setTargetAprInputs(nextInputs);
    try {
      localStorage.setItem(TARGET_APR_BY_ASSET_KEY, serializeTargetAprInputs(nextInputs));
    } catch {
      // Storage errors do not trigger transactions.
    }
  }

  function handleBuyTargetAprChange(asset: string, value: string) {
    if (value && !/^\d*(?:\.\d*)?$/.test(value)) return;
    const nextInputs = { ...buyTargetAprInputs, [asset]: value };
    setBuyTargetAprInputs(nextInputs);
    try {
      localStorage.setItem(BUY_TARGET_APR_STORAGE_KEY, serializeTargetAprInputs(nextInputs));
    } catch {
      // BUY analysis is entirely separate from SELL signing inputs.
    }
  }

  function openSellWorkspaceFor(asset: string) {
    setSellSelected([asset]);
    setTradeMode('sell');
    setPositionsExpanded(true);
    setExpandedPositionKey(null);
    window.requestAnimationFrame(() =>
      document.getElementById("positions-table-content")?.scrollIntoView({behavior:"smooth",block:"nearest"})
    );
    // Do not automatically open preflight, sign or POST.
  }

  function handleQuoteToggle(position: EnrichedPosition) {
    const key = getPositionKey(position);
    if (expandedPositionKey === key) {
      setExpandedPositionKey(null);
      return;
    }

    setExpandedPositionKey(key);
    const state = quoteStates[key];
    if (!state || state.thresholdAprPercent !== holdAprThreshold || state.status === "error") {
      void loadPositionQuote(position);
    }
  }

  function handleQuoteRefresh(position: EnrichedPosition) {
    setExpandedPositionKey(getPositionKey(position));
    void loadPositionQuote(position, holdAprThreshold, true);
  }

  // Table columns definition with lucide icons and custom render cells
  // 定义表格每一列的数据绑定及其 UI 渲染细节，使用 Tailwind 精准样式控制
  const columns = useMemo<ColumnDef<EnrichedPosition>[]>(
    () => [
      {
        accessorKey: "title",
        header: isEnglish ? "Market / outcome" : "分析市场 / 方向",
        cell: ({ row }) => {
          const position = row.original;
          const marketUrl = getMarketUrl(position);
          const quoteKey = getPositionKey(position);
          const quoteExpanded = expandedPositionKey === quoteKey;
          const quoteToggleLabel = quoteExpanded
            ? (isEnglish ? "Hide position detail" : "收起仓位详情")
            : (isEnglish ? "Show position detail" : "展开仓位详情");
          return (
            <div className="ui-market-column">
              <div className="flex items-start gap-2 md:block">
                <MarketTitle
                  key={quoteKey}
                  title={position.title}
                  outcome={position.outcome}
                  marketUrl={marketUrl}
                  language={language}
                />
                {position.status !== "redeemable" ? (
                  <button
                    type="button"
                    onClick={() => handleQuoteToggle(position)}
                    aria-expanded={quoteExpanded}
                    aria-label={quoteToggleLabel}
                    title={isEnglish ? "Position detail" : "仓位详情"}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-cyan-500/20 bg-cyan-500/5 text-cyan-400 transition-colors hover:border-cyan-400/50 hover:bg-cyan-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 md:hidden"
                  >
                    {quoteExpanded ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                  </button>
                ) : null}
              </div>
              {position.status !== "redeemable" ? (
                <button
                  type="button"
                  onClick={() => handleQuoteToggle(position)}
                  aria-expanded={quoteExpanded}
                  aria-label={quoteToggleLabel}
                  className="ui-detail-toggle mt-1 hidden items-center gap-1 md:inline-flex"
                >
                  {quoteExpanded ? <ChevronUp className="h-3 w-3" aria-hidden="true" /> : <ChevronDown className="h-3 w-3" aria-hidden="true" />}
                  {isEnglish ? "Position details" : "仓位详情"}
                </button>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "pricePath",
        accessorFn: (row) => row.curPrice,
        header: isEnglish ? "Entry → current (%)" : "建仓价 → 当前价 (%)",
        cell: ({ row }) => {
          const { avgPrice, curPrice, cashPnl } = row.original;
          const currentPriceColor = Number.isFinite(avgPrice) && Number.isFinite(curPrice)
            ? curPrice > avgPrice
              ? "text-emerald-400"
              : curPrice < avgPrice
                ? "text-rose-400"
                : "text-cyan-300"
            : "text-cyan-300";
          const holdingReturn = calculateHoldingReturn(row.original);
          const hasCashPnl = typeof cashPnl === "number" && Number.isFinite(cashPnl);
          const hasHoldingReturn = typeof holdingReturn === "number" && Number.isFinite(holdingReturn);
          const cashPnlClass = hasCashPnl
            ? cashPnl >= 0 ? "text-emerald-400" : "text-rose-400"
            : "text-slate-500";
          const holdingReturnClass = hasHoldingReturn
            ? holdingReturn >= 0 ? "text-emerald-400" : "text-rose-400"
            : "text-slate-500";
          return (
            <div className="ui-number">
              <div className="whitespace-nowrap">
                <span className="font-medium text-slate-400">{formatPercent(avgPrice, 1)}</span>
                <span className="mx-1 text-slate-600">→</span>
                <span className={`font-semibold ${currentPriceColor}`}>{formatPercent(curPrice, 1)}</span>
              </div>
              {/* Mobile: consolidate performance under Entry → Current.
                  On desktop, keep the dedicated sortable P&L / Return column. */}
              <div className="mt-1 whitespace-nowrap text-xs md:hidden">
                <span className="sr-only">{isEnglish ? "P&L" : "持有盈亏"}</span>
                <span className={`font-semibold ${cashPnlClass}`}>
                  {hasCashPnl
                    ? `${cashPnl >= 0 ? "+" : "-"}${formatMoneyCompact(Math.abs(cashPnl))}`
                    : "—"}
                </span>
              </div>
              <div className="mt-1 whitespace-nowrap text-xs md:hidden">
                <span className="sr-only">{isEnglish ? "Return" : "收益率"}</span>
                <span className={`font-semibold ${holdingReturnClass}`}>
                  {hasHoldingReturn
                    ? `${holdingReturn >= 0 ? "+" : ""}${formatPercent(holdingReturn)}`
                    : "—"}
                </span>
              </div>
            </div>
          );
        },
      },
      {
        id: "dailyChange",
        accessorFn: position => {
          const change = calculateDailyPriceChange(
            position.curPrice, previousTokenPrices.get(position.asset), hasReferencePrices,
          );
          return change.kind === "ok" ? change.rate : undefined;
        },
        sortUndefined: "last",
        sortDescFirst: true,
        header: () => (
          <span title={hasRecentReference
            ? (isEnglish
                ? `Change since most recent available snapshot on ${dailyPositionHistory?.baselineDate}; NOT yesterday or rolling 24h.`
                : `相对于最近有效快照（${dailyPositionHistory?.baselineDate}）的变化；不是较昨日，也不是滚动 24 小时。`)
            : (isEnglish
                ? "Current token price versus yesterday's Beijing-time snapshot; not rolling 24h."
                : "当前合约价格相对于昨日北京时间的快照；不是滚动 24h 涨跌幅。")
          }>
            {hasRecentReference
              ? (isEnglish ? `since ${referenceDateLabel?.replace("/", "-")}` : `较${referenceDateLabel}`)
              : (isEnglish ? "D1 Change" : "较昨日")}
          </span>
        ),
        cell: ({ row }) => {
          const change = calculateDailyPriceChange(
            row.original.curPrice,
            previousTokenPrices.get(row.original.asset),
            hasReferencePrices,
          );
          if (change.kind === "new") {
            return <span title={hasRecentReference
              ? (isEnglish ? "Token not held in most recent valid snapshot" : "最近有效快照中没有此 Token 仓位")
              : (isEnglish ? "Token not held in yesterday's wallet snapshot" : "昨日快照中没有此 Token 仓位")}
              className="inline-flex min-w-[88px] items-center text-xs font-semibold text-cyan-300">NEW</span>;
          }
          if (change.kind !== "ok" || change.rate === null || change.cents === null) {
            return <span title={hasRecentReference
              ? (isEnglish ? "No comparable price in the most recent snapshot" : "最近有效快照中没有可比较的有效价格")
              : (isEnglish ? "Yesterday's valid price is unavailable" : "昨日没有可比较的有效价格")}
              className="inline-flex min-w-[88px] items-center ui-number text-sm text-slate-500">—</span>;
          }
          const color = change.rate > 0 ? "text-emerald-400" :
            change.rate < 0 ? "text-rose-400" : "text-slate-300";
          const reference = dailyPositionHistory?.recordedAt
            ? formatShanghaiReference(dailyPositionHistory.recordedAt, language) : "—";
          const description = hasRecentReference
            ? (isEnglish
                ? `Most recent snapshot (${dailyPositionHistory?.baselineDate}) at ${reference} (Beijing): ${formatPercent(change.previousPrice, 2)} → ${formatPercent(row.original.curPrice, 2)}. NOT yesterday or rolling 24h.`
                : `最近有效快照（${dailyPositionHistory?.baselineDate}）${reference}（北京时间）：${formatPercent(change.previousPrice, 2)} → ${formatPercent(row.original.curPrice, 2)}；非较昨日，非滚动 24h。`)
            : (isEnglish
                ? `Yesterday ${reference} (Beijing): ${formatPercent(change.previousPrice, 2)} → ${formatPercent(row.original.curPrice, 2)}. Daily snapshot, not rolling 24 hours.`
                : `昨日参考 ${reference}（北京时间）：${formatPercent(change.previousPrice, 2)} → ${formatPercent(row.original.curPrice, 2)}；非滚动 24 小时。`);
          return (
            <span className="flex min-w-[88px] flex-col gap-0.5 ui-number" title={description}
              aria-label={description}>
              <span className={`whitespace-nowrap text-sm font-semibold ${color}`}>
                {formatSignedChange(change.rate * 100, 2)}%
              </span>
              <span className="whitespace-nowrap text-[11px] text-slate-400">
                {formatSignedChange(change.cents, 2)}¢
              </span>
            </span>
          );
        },
      },
      {
        accessorKey: "currentValue",
        header: isEnglish ? "Value ($)" : "持仓市值 ($)",
        cell: ({ row, getValue }) => {
          const marketKey = row.original.conditionId || row.original.asset;
          const marketValue = marketValues.get(marketKey) ?? row.original.currentValue;
          const positionWeight = totalAssetValue !== null && Number.isFinite(totalAssetValue) && totalAssetValue > 0 ? marketValue / totalAssetValue : null;
          const isHighConcentration = positionWeight !== null && positionWeight > 0.3;
          const isConcentrated = positionWeight !== null && positionWeight > 0.2;
          const riskClass = positionWeight === null ? "text-slate-500" : isHighConcentration
            ? "text-rose-400"
            : isConcentrated
              ? "text-amber-400"
              : "text-cyan-300";

          return (
            <div
              className="flex min-w-[120px] flex-col gap-0.5"
              title={isEnglish
                ? "Market position value as a share of total asset value"
                : "该市场持仓市值占资产总价值的比例"}
            >
              <span className="ui-number font-semibold text-slate-200">
                ${formatNumber(getValue<number>())}
              </span>
              <span className="flex items-center gap-1 text-xs font-semibold">
                <span className="text-slate-500">{isEnglish ? "Asset share" : "仓位占比"}</span>
                <span className={`ui-number ${riskClass}`}>{formatPercent(positionWeight)}</span>
              </span>
            </div>
          );
        },
      },
      {
        id: "holdingPerformance",
        accessorFn: (position) => position.cashPnl,
        header: isEnglish ? "P&L / return" : "持有收益 / 收益率",
        cell: ({ row }) => {
          const { cashPnl } = row.original;
          const holdingReturn = calculateHoldingReturn(row.original);
          const hasCashPnl = typeof cashPnl === "number" && Number.isFinite(cashPnl);
          const hasHoldingReturn = typeof holdingReturn === "number" && Number.isFinite(holdingReturn);
          const cashPnlClass = hasCashPnl
            ? cashPnl >= 0 ? "text-emerald-400" : "text-rose-400"
            : "text-slate-500";
          const holdingReturnClass = hasHoldingReturn
            ? holdingReturn >= 0 ? "text-emerald-400" : "text-rose-400"
            : "text-slate-500";

          return (
            <div
              title={isEnglish ? "Sort by holding P&L" : "按持有收益金额排序"}
              className="flex min-w-28 flex-col gap-0.5 ui-number"
            >
              <span className={`whitespace-nowrap font-semibold ${cashPnlClass}`}>
                {hasCashPnl
                  ? `${cashPnl >= 0 ? "+" : "-"}${formatMoneyCompact(Math.abs(cashPnl))}`
                  : "—"}
              </span>
              <span className="flex items-center gap-1 text-xs">
                <span className="font-sans font-medium text-slate-500">
                  {isEnglish ? "Return" : "收益率"}
                </span>
                <span className={`font-semibold ${holdingReturnClass}`}>
                  {hasHoldingReturn
                    ? `${holdingReturn >= 0 ? "+" : ""}${formatPercent(holdingReturn)}`
                    : "—"}
                </span>
              </span>
            </div>
          );
        },
      },
      {
        id: "marketApr",
        accessorFn: (position) => position.holdApr,
        header: isEnglish ? "Combined Hold APR" : "综合持有 APR",
        cell: ({ row }) => {
          const { holdApr, markApr, holdingRewardEligible, holdingRewardApr } = row.original;
          const isLow = holdApr !== null && holdApr * 100 <= holdAprThreshold;
          // Only show a second APR line when Holding Rewards actually change the total.
          const showBreakdown = typeof holdApr === "number" && typeof markApr === "number" &&
            Math.abs(holdApr - markApr) > 1e-9;
          return (
            <span
              className={`flex min-w-24 items-center gap-1 ui-number font-semibold ${
                holdApr === null || !Number.isFinite(holdApr) ? "text-slate-500" : isLow ? "text-amber-300" : "text-slate-100"
              }`}
            >
              {isLow && <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
              <span className="flex flex-col gap-0.5">
                <span>{formatPercent(holdApr)}</span>
                {showBreakdown && (
                  <span className="text-[11px] font-medium text-slate-400">
                    {isEnglish ? "Mark" : "市场"} {formatPercent(markApr)}
                    {holdingRewardEligible === true && holdingRewardApr > 0
                      ? ` + Reward ${formatPercent(holdingRewardApr)}`
                      : ""}
                  </span>
                )}
              </span>
            </span>
          );
        },
      },
      {
        accessorKey: "daysToSettle",
        header: isEnglish ? "Settlement" : "到期信息",
        cell: ({ row }) => {
          const value = row.original.daysToSettle;
          const days = Number.isFinite(value) ? Math.max(0, value).toFixed(1) : "—";
          return (
            <div className="flex min-w-28 flex-col gap-0.5">
              <span className="font-medium text-slate-200">{formatSettlementDate(row.original.endDate, language)}</span>
              <span className="ui-number text-xs text-slate-400">
                {isEnglish ? `${days} days left` : `剩余 ${days} 天`}
              </span>
            </div>
          );
        },
      },
      {
        id: "volume24h",
        accessorFn: position => marketActivity[getPositionKey(position)]?.volume24h ?? undefined,
        sortUndefined: "last",
        header: () => <span title={isEnglish ? "Rolling 24-hour volume for this binary market, including both outcomes; distinct from the daily price snapshot." : "此二元子市场滚动 24 小时成交量，包含两个结果；时间窗口不同于较昨日快照。"}>{isEnglish ? "24h Volume" : "24h 成交量"}</span>,
        cell: ({ row }) => {
          const item = marketActivity[getPositionKey(row.original)];
          const label = item?.volumeObservedAt ? (isEnglish ? `Market volume observed ${formatShanghaiReference(item.volumeObservedAt, language)} (Beijing)` : `子市场成交量，获取于北京时间 ${formatShanghaiReference(item.volumeObservedAt, language)}`) : (isEnglish ? "Volume unavailable" : "成交量不可用");
          return <span className="ui-number text-slate-200" title={label} aria-label={label}>{formatMoneyCompact(item?.volume24h)}</span>;
        },
      },
      {
        id: "spread",
        accessorFn: position => marketActivity[getPositionKey(position)]?.spread ?? undefined,
        sortUndefined: "last",
        header: () => <span title={isEnglish ? "Best ask minus best bid for the held outcome; not a quote for the full position." : "持仓方向的卖一减买一；不代表整笔仓位的实际成交价。"}>{isEnglish ? "Spread" : "买卖价差"}</span>,
        cell: ({ row }) => {
          const item = marketActivity[getPositionKey(row.original)];
          const available = item?.spread !== null && item?.spread !== undefined;
          const label = available ? (isEnglish ? `Bid ${formatPercent(item.bestBid, 2)} / ask ${formatPercent(item.bestAsk, 2)}; observed ${formatShanghaiReference(item.bookObservedAt!, language)} (Beijing)` : `买一 ${formatPercent(item.bestBid, 2)} / 卖一 ${formatPercent(item.bestAsk, 2)}；获取于北京时间 ${formatShanghaiReference(item.bookObservedAt!, language)}`) : (isEnglish ? "Spread unavailable: missing or invalid book side" : "价差不可用：订单簿缺少一侧或数据异常");
          return <span className="flex flex-col items-end ui-number text-slate-200" title={label} aria-label={label}>
            <span>{available ? `${(item.spread! * 100).toFixed(2)}¢` : "—"}</span>
            {available && <span className="text-[11px] text-slate-400">{formatPercent(item.bestBid, 1)} / {formatPercent(item.bestAsk, 1)}</span>}
          </span>;
        },
      },
    ],
    [dailyPositionHistory, expandedPositionKey, handleQuoteToggle, hasReferencePrices, hasRecentReference, referenceDateLabel, holdAprThreshold, isEnglish, language, marketActivity, marketValues, previousTokenPrices, totalAssetValue]
  );

  // Setup React Table instance
  // 初始化 React Table 表格引擎实例
  const table = useReactTable({
    data: filteredPositions,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId: row=>`${row.proxyWallet.toLowerCase()}:${row.asset}`,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // Share this existing TanStack table order and quote cache with SELL review.
  const sharedSellQuotes=useMemo(()=>Object.fromEntries(positions.flatMap(p=>{
    const state=quoteStates[getPositionKey(p)];
    return state?.status==='ready'&&state.quote
      ?[[p.asset,{quote:state.quote,fetchedAt:state.fetchedAt??0}] as const]:[];
  })),[positions,quoteStates]);
  const sortedSellAssets=table.getRowModel().rows.map(row=>row.original.asset);

  // Save new address queries in local memory and enforce history limit
  // 将新查询到的钱包地址存入历史缓存记录中，并按上限裁剪数量
  function pushHistory(addr: string) {
    setHistory((prev) => {
      const next = [addr, ...prev.filter((a) => a !== addr)].slice(0, MAX_HISTORY);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore errors / 忽略异常
      }
      return next;
    });
  }

  // Remove queries from search history
  // 从历史查询记录中清除指定钱包地址
  function removeHistory(addr: string) {
    setHistory((prev) => {
      const next = prev.filter((a) => a !== addr);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore errors / 忽略异常
      }
      return next;
    });
  }

  // Primary API trigger to run positions and balance check on a wallet address
  // 核心查询函数：触发后端 API 获取指定钱包的持仓分析数据以及 pUSD 现金资产
  function abortQuotes(){
    quoteRequestVersion.current++;
    for(const controller of Object.values(quoteControllers.current))controller.abort();
    quoteControllers.current={};
  }
  function invalidatePortfolio(){
    queryRequestVersion.current++;queryController.current?.abort();abortQuotes();
    setData(null);setLoadedPortfolioAddress(null);setPortfolioHistory(null);setDailyPositionHistory(null);
    setQuoteStates({});setExpandedPositionKey(null);setLoading(false);setError(null);
    setSellSelected([]);setSellQuantities({});setReviewRequest(null);setOrderCenterRequest(null);
  }
  function editAddress(next:string){
    profileRequestVersion.current++;setProfileStatus(status=>status==="loading"?"idle":status);
    invalidatePortfolio();setAddress(next);
    const url=new URL(window.location.href);url.searchParams.delete("address");window.history.replaceState(null,"",url);
  }
  async function runQuery(addr: string,threshold=holdAprThreshold) {
    invalidatePortfolio();
    const requestVersion = queryRequestVersion.current;
    const controller=new AbortController();queryController.current=controller;
    setLoading(true);
    try {
      const {portfolio:json,history:historyJson,change:changeJson}=await fetchDashboardPortfolio<HistoryResponse,DailyPositionResponse>(addr,threshold,DUST_POSITION_VALUE_USD,controller.signal);
      if (requestVersion !== queryRequestVersion.current) return;
      setData(json as ApiResponse);
      setLoadedPortfolioAddress(addr);
      setPortfolioHistory(historyJson);
      setDailyPositionHistory(changeJson);
      pushHistory(addr);

      const url = new URL(window.location.href);
      url.searchParams.set("address", addr);
      window.history.replaceState(null, "", url);
    } catch (err) {
      if (requestVersion !== queryRequestVersion.current) return;
      setData(null);
      setPortfolioHistory(null);
      setDailyPositionHistory(null);
      setError(portfolioErrorMessage(err,isEnglish));
    } finally {
      if (requestVersion === queryRequestVersion.current) setLoading(false);
    }
  }

  // Handle manual input search submission
  // 提交输入表单执行查询
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    profileRequestVersion.current += 1;
    setProfileStatus(status => status === "loading" ? "idle" : status);
    const trimmed = address.trim();
    if (!trimmed) return;
    await runQuery(trimmed);
  }

  // Click handler to trigger queries from search history pills
  // 快捷查询：点击历史记录徽章时快速激活对应地址查询
  function handleHistoryClick(addr: string) {
    profileRequestVersion.current += 1;
    setProfileStatus(status => status === "loading" ? "idle" : status);
    setAddress(addr);
    void runQuery(addr);
  }

  // Keep the dashboard shell visible before the first query and make the
  // empty/loading state explicit instead of conditionally removing the whole
  // statistics and positions sections.
  const emptyMetricValue = isEnglish ? "No data yet" : "等待查询";
  const historyStart = portfolioHistory?.metrics.cashFlow?.periods?.sinceStart?.from ?? portfolioHistory?.metrics.firstRecordedAt;
  const historyLatest = portfolioHistory?.metrics.latestRecordedAt;
  const yesterdayRecordedAt = portfolioHistory?.metrics.yesterdayRecordedAt;
  const firstDay = historyStart && Number.isFinite(Date.parse(historyStart))
    ? shanghaiCalendarDay(new Date(historyStart)) : null;
  const firstDayLabel = firstDay ? firstDay.slice(5).replace("-", "/") : null;
  const performanceLatest=portfolioHistory?.metrics.cashFlow?.valuation?.performanceThrough??historyLatest;
  const historyReference = performanceLatest
    ? formatShanghaiReference(performanceLatest, language) : null;
  const historyHint = isEnglish
    ? "Investment P/L excludes reported deposits and withdrawals. Returns use linked Modified Dietz; unrealized P/L and rewards remain included. All timestamps are Beijing time."
    : "投资盈亏扣除官方记录入金、加回出金，包含未实现盈亏及奖励；收益率采用链式 Modified Dietz 估算。时间均为北京时间。";
  const sevenDay=historyPeriodDisplay(portfolioHistory?.metrics,7,isEnglish);
  const thirtyDay=historyPeriodDisplay(portfolioHistory?.metrics,30,isEnglish);
  const dailyHistoryHint = isEnglish
    ? "Today's versus yesterday's recorded assets, adjusted for cash flows between actual snapshot times. Not a rolling 24-hour return."
    : "按北京时间实际快照间隔调整入出金；任一天缺失均不计算，并非滚动24小时收益。";
  const fetchedAtLabel = loading
    ? (isEnglish ? "Loading portfolio…" : "正在读取持仓数据…")
    : data ? `${isEnglish ? "Read started" : "持仓读取始于"} ${formatDateTime(data.fetchedAt, language)}` : emptyMetricValue;
  const emptyPositionsMessage = loading
    ? (isEnglish ? "Loading positions…" : "正在读取持仓数据…")
    : data
      ? (isEnglish ? "No qualifying positions found." : "未在此钱包中分析到符合条件的持仓数据。")
      : (isEnglish ? "Enter a wallet address and click Analyze." : "请输入钱包地址并点击查询分析，查看仓位数据。");

  return (
    <main id="main-content" className="ui-main ui-workspace relative z-10 mx-auto w-full">
      
      {/* 
        * Dashboard Header Brand & Description
        * 顶部系统主标题与装饰标徽
        */}
      <div className="ui-hero ui-page-header flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="ui-eyebrow mb-2">
            <span className="ui-brand-icon"><Zap className="h-4 w-4" aria-hidden="true"/></span>
            Polymarket · Portfolio
          </div>
          <h1 className="ui-page-title text-balance">
            {isEnglish ? "Portfolio overview" : "持仓收益概览"}
          </h1>
          <p className="ui-page-description mt-1 max-w-2xl">
            {isEnglish
              ? "Estimate annualized returns to settlement at current prices, and flag low-APR, losing, and redeemable positions."
              : "按当前价格计算到期年化，快速识别低 APR、亏损和可赎回仓位。"}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 self-start lg:self-auto">
        <a href="/accounts" className="ui-button-secondary px-3 py-2 text-xs font-semibold">{isEnglish?"All Accounts":"全部账户"}</a>
        <a href={/^0x[0-9a-f]{40}$/i.test(address.trim())?"/maturity?address="+encodeURIComponent(address.trim()):"/maturity"} className="ui-button-secondary px-3 py-2 text-xs font-semibold">{isEnglish?"Maturity & P/L":"资金日历"}</a>
        <ThemeSwitch language={language} />
        <div className="ui-segmented" aria-label={isEnglish ? "Language" : "语言"}>
          <Languages className="ml-2 h-4 w-4 text-cyan-400" aria-hidden="true" />
          <button
            type="button"
            onClick={() => changeLanguage("zh")}
            aria-pressed={!isEnglish}
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${!isEnglish ? "font-semibold" : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"}`}
          >
            中文
          </button>
          <button
            type="button"
            onClick={() => changeLanguage("en")}
            aria-pressed={isEnglish}
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${isEnglish ? "font-semibold" : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"}`}
          >
            EN
          </button>
        </div>
        </div>
      </div>



      {/* 
        * Search Bar & Configurations Container
        * 地址检索框与年化告警阈值调节面板
        */}
      <CollapsibleCard cardId="portfolio.account" title={isEnglish?"Account workspace":"账户工作区"} language={language} summary={address.trim()?shortenAddress(address.trim())+" · "+holdAprThreshold+"%":holdAprThreshold+"%"} className="ui-card-account">
      <section className="ui-account-grid" aria-label={isEnglish?"Account workspace":"账户工作区"}>
        
        {/* Search Address Input Card / 钱包地址查询输入卡片 */}
        <div className="ui-account-main min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="ui-section-label flex items-center gap-2">
              <Wallet className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              {isEnglish ? "Wallet analysis" : "账户检索与分析"}
            </h2>
            {(data || loading) && (
              <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                {loading
                  ? <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none text-cyan-400" aria-hidden="true" />
                  : <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                {fetchedAtLabel}
              </span>
            )}
          </div>
          <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2.5" aria-busy={loading}>
            <div className="relative min-w-[200px] flex-[1_1_280px]">
              <label htmlFor="wallet-address" className="sr-only">{isEnglish ? "EVM wallet address" : "EVM 钱包地址"}</label>
              <input
                id="wallet-address"
                name="address"
                autoComplete="off"
                spellCheck={false}
                inputMode="text"
                required
                pattern="0x[a-fA-F0-9]{40}"
                title={isEnglish ? "Enter a valid 42-character EVM wallet address." : "请输入以 0x 开头的 42 位 EVM 钱包地址。"}
                value={address}
                onChange={(e) => editAddress(e.target.value)}
                placeholder={isEnglish ? "EVM wallet address, e.g. 0x1234…" : "输入 EVM 钱包地址，如 0x1234…"}
                className="ui-input h-10 w-full pl-3 pr-11 font-mono text-sm placeholder:font-sans placeholder:text-slate-500"
              />
              {address && (
                <button
                  type="button"
                  onClick={() => editAddress("")}
                  aria-label={isEnglish ? "Clear wallet address" : "清空钱包地址"}
                  title={isEnglish ? "Clear wallet address" : "清空钱包地址"}
                  className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="ui-button-primary h-10 cursor-pointer px-5 text-sm disabled:cursor-wait"
            >
              {loading ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Search aria-hidden="true" className="h-4 w-4" />}
              {isEnglish ? "Analyze" : "查询分析"}
            </button>
          </form>

          {/* Search History Badges List / 历史检索地址胶囊徽章列表 */}
          {history.length > 0 && (
            <div className="mt-2.5 flex items-center gap-2 overflow-x-auto overscroll-x-contain pb-1" aria-label={isEnglish ? "Recent wallet searches" : "最近查询的钱包"}>
              <span className="shrink-0 text-xs font-medium text-slate-400">{isEnglish ? "Recent" : "最近"}</span>
              {history.map((addr) => (
                <span
                  key={addr}
                  className="group/badge inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/70 bg-slate-950/60 pl-3 pr-1 text-xs text-slate-300 transition-colors hover:border-cyan-500/40"
                >
                  <button
                    type="button"
                    onClick={() => handleHistoryClick(addr)}
                    disabled={loading}
                    title={addr}
                    className="cursor-pointer py-2 font-mono text-[11px] transition-colors hover:text-cyan-300 focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:opacity-50"
                  >
                    {shortenAddress(addr)}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeHistory(addr)}
                    aria-label={`${isEnglish ? "Remove wallet" : "移除钱包"} ${shortenAddress(addr)}`}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="ui-account-wallet">
      <WalletConnectPanel language={language} embedded />
      {isConnected && <div role="status" className="ui-profile-line mt-2 break-words text-xs leading-5 text-slate-400">
        {profileStatus === "loading" ? (isEnglish ? "Looking up Polymarket profile…" : "正在查找 Polymarket 账户…") :
         profileStatus === "found" ? <span className="break-all">{isEnglish ? "Polymarket position address" : "Polymarket 持仓地址"}: <span className="font-mono text-cyan-200">{profileAddress}</span>{isEnglish ? " · Check against your Polymarket profile." : " · 请与 Polymarket 个人资料中的地址核对。"}</span> :
         profileStatus === "not_found" ? (isEnglish ? "No public profile found. Enter the position address manually." : "未找到公开资料，请手动输入 Polymarket 持仓地址。") :
         profileStatus === "invalid_profile" ? (isEnglish ? "Profile has no valid position address. Enter it manually." : "公开资料未返回有效持仓地址，请手动输入。") :
         profileStatus === "unavailable" ? (isEnglish ? "Profile lookup unavailable. Enter the position address manually or reconnect to retry." : "账户查询暂不可用，请手动输入持仓地址，或重新连接重试。") : null}
      </div>}
          </div>
        </div>

        {/* Global Warnings Parameter Card / 报警参数面板卡片 */}
        <div className="ui-account-settings min-w-0">
          <h2 className="ui-section-label mb-3 flex items-center gap-2">
            <Percent className="h-4 w-4 text-indigo-300" aria-hidden="true" />
            {isEnglish ? "Hold APR threshold" : "继续持有 APR 警报阈值"}
          </h2>
          <div className="flex flex-col gap-3">
            <label htmlFor="hold-apr-threshold" className="text-xs leading-5 text-slate-400">
              {isEnglish
                ? "Combined holding APR watch threshold and default SELL target Mark APR (different bases). Per-position SELL overrides stay unchanged. Cloudflare alerts use a separate 10% threshold."
                : "综合持有 APR 预警线，同时作为 SELL 目标 Mark APR 默认值（口径不同）。单仓自定义不变；Cloudflare 独立阈值为 10%。"}
            </label>
            <div className="relative mt-1">
              <input
                id="hold-apr-threshold"
                name="holdAprThreshold"
                autoComplete="off"
                inputMode="decimal"
                min="0"
                type="number"
                step="0.5"
                value={holdAprThreshold}
                onChange={handleThresholdChange}
                className="ui-input ui-number h-10 w-full px-3 pr-10 text-sm font-semibold"
              />
              <span aria-hidden="true" className="pointer-events-none absolute right-4 top-3 text-sm font-bold text-indigo-300">%</span>
            </div>
          </div>
        </div>
      </section>
      </CollapsibleCard>

      {/* 
        * Error prompt feedback overlay
        * 异常及失败信息捕获面板
        */}
      {error && (
        <div role="alert" className="ui-balance-notice ui-query-error">
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">{isEnglish ? "Request failed:" : "查询异常:"}</span> {error}
          </div>
        </div>
      )}

      {/*
        * Metrics & Statistics Dashboard (Always rendered with an empty state)
        * 账户总体业绩卡片与统计分析结果：查询前保留完整页面骨架
        */}
      {/* Dashboard Summary Statistics Cards Grid / 指标概览区块 */}
      <CollapsibleCard cardId="portfolio.assets" title={isEnglish?"Asset summary":"资产概览"} language={language} summary={formatUsd(data?.summary.totalBalance)+" · APR "+formatPercent(data?.summary.avgHoldApr)} className="ui-card-kpis">
      <section className="ui-kpi-grid" aria-label={isEnglish?"Asset summary":"资产概览"}>
            <SummaryCard
              primary
              label={isEnglish ? "Total portfolio value" : "资产总价值"}
              value={formatUsd(data?.summary.totalBalance)}
              icon={<DollarSign className="h-4 w-4 text-cyan-400" />}
              tooltip={isEnglish ? "Available balance + current position value" : "总余额 + 仓位当前市值总和"}
            />
            <SummaryCard
              label={isEnglish ? "Available balance" : "链上可用余额"}
              value={formatUsd(data?.summary.availableBalance)}
              icon={<Wallet className="h-4 w-4 text-emerald-400" />}
              tooltip={isEnglish ? "On-chain pUSD balance, before accounting for open BUY orders" : "链上 pUSD 余额，尚未扣除未成交 BUY 挂单占用"}
            />
            <SummaryCard
              label={isEnglish ? "Position value" : "当前持仓市值"}
              value={formatUsd(data?.summary.totalValue)}
              icon={<Activity className="h-4 w-4 text-indigo-400" />}
              tooltip={isEnglish ? "Current market value of all positions" : "用户当前所有未结算的持仓当前市价总价值"}
            />
            <SummaryCard
              primary
              label={isEnglish ? "Weighted combined hold APR" : "加权综合持有 APR"}
              value={data ? formatPercent(data.summary.avgHoldApr) : "—"}
              icon={<TrendingUp className="h-4 w-4 text-fuchsia-400" />}
              tooltip={isEnglish ? "Known active-position APRs weighted by market value. Unknown rates are excluded; see data coverage below." : "按已知 APR 的未赎回仓位市值加权；未知 APR 不按零计算，覆盖比例见风险面板。奖励仅计入已确认资格。"}
            />

      </section>
      </CollapsibleCard>
      {cashBalanceUnavailable && (
        <p role="status" className="ui-balance-notice">
          <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
          {isEnglish
            ? "Cash balance temporarily unavailable. Total portfolio value and asset shares are unknown; positions and holding APR are still available. Analyze again to retry."
            : "链上余额暂不可用，资产总价值及仓位占比暂无法确认。持仓市值和综合持有 APR 仍可查看，请重新查询。"}
        </p>
      )}

      {data?.freshness&&data.freshness.rewardKnownMarkets<data.freshness.rewardTotalMarkets&&<p role="status" className="ui-balance-notice"><AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0"/>{isEnglish?"Some reward eligibility is unknown. Combined APR excludes unverified rewards.":"部分奖励资格未核实，综合 APR 暂不包含未知奖励。"}</p>}
      {data && data.summary.totalValue===null && <p role="status" className="ui-balance-notice">{isEnglish?"One or more position valuations are missing. Total assets and exposure ratios are unavailable.":"部分仓位估值缺失，持仓市值、资产总额和集中度暂不可用。"}</p>}
      <section className="ui-history-grid" aria-label={isEnglish?"Portfolio performance":"资产历史表现"}>
        <CollapsibleCard cardId="portfolio.performance" title={isEnglish?"Investment performance":"投资收益表现"} language={language} summary={(isEnglish?"Yesterday ":"较昨日 ")+formatHistoryChange(portfolioHistory?.metrics.change1d,portfolioHistory?.metrics.balanceChange1d,isEnglish).split("\n")[0]} className="ui-card-performance">
        <div className="ui-history-metrics" role="group" aria-labelledby="performance-summary-title">
          <h2 id="performance-summary-title" className="sr-only">{isEnglish?"Performance":"收益表现"}</h2>
        <HistoryMetric
          label={firstDayLabel ? (isEnglish ? `Since ${firstDayLabel} / Ann.` : `${firstDayLabel}以来变化 / 年化`) : (isEnglish ? "Change since first record" : "记录以来变化 / 年化")}
          tooltip={[historyStart ? formatShanghaiReference(historyStart, language) : null, historyReference, historyHint].filter(Boolean).join(" · ")}
          value={data ? formatHistoryChange(
            portfolioHistory?.metrics.changeSinceStart,
            portfolioHistory?.metrics.balanceChangeSinceStart,
            isEnglish,
            portfolioHistory?.metrics.annualizedSinceStart,
          ) : emptyMetricValue}
          icon={<Database className="h-4 w-4 text-cyan-400" />}
        />
        <HistoryMetric
          label={isEnglish ? "Change vs yesterday" : "较昨日变化"}
          value={data ? formatHistoryChange(
            portfolioHistory?.metrics.change1d,
            portfolioHistory?.metrics.balanceChange1d,
            isEnglish,
          ) : emptyMetricValue}
          tooltip={[yesterdayRecordedAt ? formatShanghaiReference(yesterdayRecordedAt, language) : null, historyReference, dailyHistoryHint, historyHint].filter(Boolean).join(" · ")}
          note={data ? (!portfolioHistory ? (isEnglish ? "History read unavailable" : "历史数据读取失败") : portfolioHistory.metrics.change1d == null ? (isEnglish ? "Daily reference unavailable" : "今日或昨日数据不足") : historyReference ? (isEnglish ? `Snapshot: ${historyReference}` : `快照：${historyReference}`) : undefined) : undefined}
          icon={<CalendarClock className="h-4 w-4 text-slate-400" />}
        />
        <HistoryMetric
          label={isEnglish ? `${sevenDay.days}-day change` : `${sevenDay.days} 日变化 / 年化`}
          note={sevenDay.note}
          tooltip={[sevenDay.reference ? formatShanghaiReference(sevenDay.reference.from, language) : null, historyReference, sevenDay.note, historyHint].filter(Boolean).join(" · ")}
          value={data ? formatHistoryChange(
            portfolioHistory?.metrics.change7d,
            portfolioHistory?.metrics.balanceChange7d,
            isEnglish,
            portfolioHistory?.metrics.annualized7d,
          ) : emptyMetricValue}
          icon={<CalendarClock className="h-4 w-4 text-amber-400" />}
        />
        <HistoryMetric
          label={isEnglish ? `${thirtyDay.days}-day change` : `${thirtyDay.days} 日变化 / 年化`}
          note={thirtyDay.note}
          tooltip={[thirtyDay.reference ? formatShanghaiReference(thirtyDay.reference.from, language) : null, historyReference, thirtyDay.note, historyHint].filter(Boolean).join(" · ")}
          value={data ? formatHistoryChange(
            portfolioHistory?.metrics.change30d,
            portfolioHistory?.metrics.balanceChange30d,
            isEnglish,
            portfolioHistory?.metrics.annualized30d,
          ) : emptyMetricValue}
          icon={<CalendarClock className="h-4 w-4 text-indigo-400" />}
        />
        </div>
        {portfolioHistory?.metrics.cashFlow && <CashFlowDetails info={portfolioHistory.metrics.cashFlow} isEnglish={isEnglish}/>}
        </CollapsibleCard>
        {data && !loading && !portfolioHistory && (
          <p role="status" className="ui-balance-notice">
            <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
            {isEnglish ? "Portfolio history could not be loaded. Analyze again to retry. Live holdings remain available." : "历史资产数据读取失败，请重新查询；实时持仓不受影响。"}
          </p>
        )}
        <PortfolioHistoryChart snapshots={portfolioHistory?.snapshots ?? []} language={language} />
      </section>


      {data&&<PortfolioRiskPanel summary={data.summary} positions={positions} orders={clobSnapshot.orders} ordersReady={clobSnapshot.ready} observedAt={clobSnapshot.observedAt} wallet={loadedPortfolioAddress??""} language={language}/>}

      {/* Positions detailed tables container / 仓位细分数据列表 */}
      <div className="ui-surface ui-position-workspace relative overflow-hidden ui-collapsible-positions" data-expanded={positionsExpanded}>

        <div className="ui-section-toolbar flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h2 className="ui-section-title flex items-center gap-2">
              <Activity className="h-5 w-5 text-cyan-400" aria-hidden="true" />
              {isEnglish ? "Positions & Trading" : "仓位与交易"}
            </h2>
            <div className="ui-position-expanded-only">
            <p className="mt-1 text-xs leading-5 text-slate-400">
              {isEnglish
                ? "One position table. Switch between performance and SELL planning; signing always requires a fresh review."
                : "同一张仓位表可切换收益与卖出规划；真实下单必须逐笔重新审核。"}
            </p>
            {data && (
              <p className="mt-1 text-[11px] leading-5 text-slate-500">
                {dailyPositionHistory?.status === "ok" && dailyPositionHistory.recordedAt
                  ? hasRecentReference
                    ? (isEnglish
                      ? `Since most recent snapshot (${dailyPositionHistory.baselineDate}): ${formatShanghaiReference(dailyPositionHistory.recordedAt, language)} Beijing time. Yesterday's snapshot is missing; NOT a one-day change.`
                      : `较最近快照（${referenceDateLabel}）：${formatShanghaiReference(dailyPositionHistory.recordedAt, language)}（北京时间）。昨日快照缺失，当前不是单日涨跌幅。`)
                    : (isEnglish
                      ? `D1 Change reference: ${formatShanghaiReference(dailyPositionHistory.recordedAt, language)} Beijing time (not rolling 24h).`
                      : `较昨日参考：${formatShanghaiReference(dailyPositionHistory.recordedAt, language)}（北京时间，非滚动 24h）。`)
                  : (isEnglish
                    ? "No valid position snapshot within the last seven Beijing calendar days; unavailable values show —."
                    : "最近 7 个北京自然日内没有有效仓位价格快照；缺失数据仍显示 —。")}
              </p>
            )}
            <p className="mt-1.5 text-[11px] text-slate-500 md:hidden">
              {isEnglish ? "Swipe horizontally to view more columns" : "左右滑动查看完整仓位数据"}
            </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs lg:justify-end">
             <div role="group" aria-label={isEnglish?"Position table mode":"仓位表模式"} className="ui-segmented ui-position-expanded-only">
               <button type="button" aria-pressed={tradeMode==='yield'} onClick={()=>{setTradeMode('yield');setPositionsExpanded(true);}}
                 className={tradeMode==='yield'?"rounded-md bg-cyan-500/20 px-3 py-2 font-semibold text-cyan-200":"rounded-md px-3 py-2 text-slate-400 hover:text-slate-100"}>{isEnglish?"Holdings & yield":"持仓收益"}</button>
               <button type="button" aria-pressed={tradeMode==='sell'} onClick={()=>{setTradeMode('sell');setPositionsExpanded(true);}}
                 className={tradeMode==='sell'?"rounded-md bg-indigo-500/20 px-3 py-2 font-semibold text-indigo-200":"rounded-md px-3 py-2 text-slate-400 hover:text-slate-100"}>{isEnglish?"SELL planning":"卖出规划"}</button>
             </div>
            <div role="group" aria-label={isEnglish?"Table density":"表格密度"} className="ui-segmented hidden sm:inline-flex ui-position-expanded-only">
              <button type="button" aria-pressed={tableDensity==="comfortable"} onClick={()=>changeTableDensity("comfortable")} className="px-2.5 py-1.5 text-xs">{isEnglish?"Roomy":"舒适"}</button>
              <button type="button" aria-pressed={tableDensity==="compact"} onClick={()=>changeTableDensity("compact")} className="px-2.5 py-1.5 text-xs">{isEnglish?"Compact":"紧凑"}</button>
            </div>
            <button type="button" disabled={!isConnected||!profileAddress||profileAddress.toLowerCase()!==address.trim().toLowerCase()} onClick={()=>openOrderCenter()}
              title={!isConnected?(isEnglish?"Connect wallet first":"请先连接钱包"):undefined}
              className="ui-button-secondary px-3 py-2 text-xs disabled:cursor-not-allowed ui-position-expanded-only">
              {isEnglish?"Order center":"订单中心"} · {clobSnapshot.orders?.length??"—"}
            </button>
            <span className="ui-pill">
              {isEnglish ? `${positions.length} positions` : `${positions.length} 个仓位`}
            </span>
            {lowAprCount > 0 && (
              <span className="ui-pill ui-pill-warn">
                {isEnglish ? `${lowAprCount} below APR threshold` : `${lowAprCount} 个低 APR`}
              </span>
            )}
            <CardToggle expanded={positionsExpanded} onToggle={() => setPositionsExpanded(value => !value)} controls="positions-table-content" label={isEnglish ? "positions and trading" : "仓位与交易"} language={language} />
          </div>
        </div>


        <div className="ui-position-expanded-only">
        {tradeMode==='yield'&&<PositionFilters positions={positions} search={positionSearch} filter={positionFilter} threshold={holdAprThreshold} language={language} onSearch={value=>{setPositionSearch(value);setExpandedPositionKey(null);}} onFilter={value=>{setPositionFilter(value);setExpandedPositionKey(null);}}/>}
        </div>
        <BrowserClobPanel profileAddress={profileAddress} queryAddress={address} positions={positions} language={language}
          positionsAsOf={!loading&&data?Date.parse(data.fetchedAt):null} positionsWallet={data?loadedPortfolioAddress:null}
          activeMode={tradeMode} targetAprInputs={targetAprInputs} defaultTargetAprPercent={holdAprThreshold}
          selectedAssets={sellSelected} proposedQuantities={sellQuantities}
          onQuantityChange={(asset,value)=>setSellQuantities(old=>({...old,[asset]:value}))}
          reviewRequest={reviewRequest} orderCenterRequest={orderCenterRequest}
          onSnapshotChange={setClobSnapshot}/>
        {tradeMode==='sell'&&<div className="ui-position-expanded-only flex flex-wrap items-center gap-2 border-b border-slate-700/30 bg-slate-950/25 px-4 py-3 text-xs sm:px-6">
          <span className="mr-1 text-slate-300">{isEnglish?"Selected":"已选"} <strong>{sellSelected.length}</strong> / {positions.filter(p=>!p.redeemable&&p.size>0).length}</span>
          <button type="button" onClick={()=>setSellSelected(positions.filter(p=>!p.redeemable&&p.size>0).map(p=>p.asset))}
            className="ui-button-quiet px-3 py-2 text-xs">{isEnglish?"Select all":"全选"}</button>
          <button type="button" disabled={!sellSelected.length} onClick={()=>setSellSelected([])}
            className="ui-button-quiet px-3 py-2 text-xs disabled:opacity-40">{isEnglish?"Clear":"清空"}</button>
          <span className="flex-1"/>
          <button type="button" disabled={sellQuotesRefreshing} onClick={()=>void refreshSellPlanningQuotes()}
            className="ui-button-secondary px-3 py-2 text-xs disabled:opacity-40">
            {sellQuotesRefreshing?(isEnglish?"Refreshing…":"刷新中…"):sellSelected.length>0?(isEnglish?"Refresh selected quotes":"刷新所选报价"):(isEnglish?"Refresh all quotes":"刷新全仓报价")}
          </button>
          <button type="button" onClick={()=>beginReview('batch')}
            disabled={!clobSnapshot.ready||!sellSelected.length}
            className="ui-button-primary px-4 py-2 text-xs disabled:cursor-not-allowed">{isEnglish?"Review selected":"逐笔审核已选"}</button>
        </div>}
        <div
          role="region"
          tabIndex={0}
          aria-label={isEnglish ? "Scrollable positions table" : "可横向滚动的仓位明细表"}
          id="positions-table-content"
          hidden={!positionsExpanded}
          className="ui-table-viewport overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-400/70"
        >
          <table className="ui-table ui-positions-table w-full border-collapse text-left tabular-nums" data-density={tableDensity} data-mode={tradeMode}>
            {tradeMode==='yield'?<>
            <thead>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="border-b border-slate-800 bg-slate-950/75 text-xs text-slate-300">
                  {headerGroup.headers.map((header) => {
                    const sortDirection = header.column.getIsSorted();
                    return (
                      <th
                        key={header.id}
                        data-column={header.column.id}
                        scope="col"
                        aria-sort={sortDirection === "asc" ? "ascending" : sortDirection === "desc" ? "descending" : "none"}
                        className={`whitespace-nowrap px-2 py-2.5 font-semibold md:px-4 ${header.column.id === "holdingPerformance" ? "hidden md:table-cell" : ""}`}
                      >
                        {header.column.getCanSort() ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            title={isEnglish ? "Sort by this column" : "按此列排序"}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-1 text-left transition-colors hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            {sortDirection === "asc" && <ArrowUp aria-hidden="true" className="h-3.5 w-3.5 text-cyan-400" />}
                            {sortDirection === "desc" && <ArrowDown aria-hidden="true" className="h-3.5 w-3.5 text-cyan-400" />}
                            {!sortDirection && <ArrowUpDown aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />}
                          </button>
                        ) : (
                          <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-800/50 bg-slate-950/10">
              {table.getRowModel().rows.map((row) => {
                const positionKey = getPositionKey(row.original);
                const isExpanded = expandedPositionKey === positionKey;
                return (
                  <Fragment key={row.id}>
                    <tr className="group transition-colors duration-150 hover:bg-slate-800/30 focus-within:bg-slate-800/25">
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} data-column={cell.column.id} className={`px-2 py-3 align-middle whitespace-nowrap md:px-4 ${cell.column.id === "holdingPerformance" ? "hidden md:table-cell" : ""}`}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                    {isExpanded ? (
                      <tr className="ui-detail-row bg-slate-950/40">
                        <td colSpan={columns.length} className="px-2 pb-5 pt-1 align-top whitespace-normal md:px-4">
                          <PositionQuotePanel
                            position={row.original}
                            quoteState={quoteStates[positionKey]}
                            sellTargetAprInput={resolveSellTargetAprInput(row.original.asset,targetAprInputs,holdAprThreshold).value}
                            sellTargetCustom={resolveSellTargetAprInput(row.original.asset,targetAprInputs,holdAprThreshold).source==='custom'}
                            buyTargetAprInput={buyTargetAprInputs[row.original.asset] ?? String(DEFAULT_BUY_TARGET_APR)}
                            globalAprThreshold={holdAprThreshold}
                            orders={clobSnapshot.orders}
                            ordersReady={clobSnapshot.ready}
                            proposedQuantity={sellQuantities[row.original.asset]}
                            language={language}
                            onSellTargetAprChange={(value) => handleTargetAprChange(row.original.asset, value)}
                            onSellTargetReset={() => resetSellTargetApr(row.original.asset)}
                            onBuyTargetAprChange={(value) => handleBuyTargetAprChange(row.original.asset, value)}
                            onPlanSell={() => openSellWorkspaceFor(row.original.asset)}
                            onOpenOrders={() => openOrderCenter(row.original.asset)}
                            onRefresh={() => handleQuoteRefresh(row.original)}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
              {filteredPositions.length === 0 && (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-16 text-center text-sm font-medium text-slate-400"
                  >
                    {positions.length>0?(isEnglish?"No matching positions. Clear your filters.":"没有符合筛选条件的仓位，请清除筛选。"):emptyPositionsMessage}
                  </td>
                </tr>
              )}
            </tbody>
           </>:<>
            <thead><tr className="border-b border-slate-800 bg-slate-950/75 text-left text-xs text-slate-300">
              {(isEnglish?["Pick","Market / outcome","APR strategy","SELL limit","Shares / orders","Status / action"]:
                ["选","市场 / 方向","APR 策略","SELL 限价","份额 / 挂单","状态 / 操作"])
                .map((label,index)=><th key={label} data-column={["select","title","sellApr","sellPrice","sellShares","sellAction"][index]} scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">{label}</th>)}
            </tr></thead>
            <tbody>
              {table.getRowModel().rows.map(row=>{
                const p=row.original,cached=sharedSellQuotes[p.asset];
                const quote=cached&&Date.now()-cached.fetchedAt<5*60*1000?cached.quote:null;
                return <SellPlanRow key={p.asset} position={p} language={language}
                  aprInput={resolveSellTargetAprInput(p.asset,targetAprInputs,holdAprThreshold).value}
                  aprCustom={resolveSellTargetAprInput(p.asset,targetAprInputs,holdAprThreshold).source==='custom'}
                  globalAprThreshold={holdAprThreshold}
                  quantityInput={sellQuantities[p.asset]} quote={quote} orders={clobSnapshot.orders} ordersReady={clobSnapshot.ready}
                  selected={sellSelected.includes(p.asset)}
                  onAprChange={value=>handleTargetAprChange(p.asset,value)}
                  onAprReset={()=>resetSellTargetApr(p.asset)}
                  onQuantityChange={value=>setSellQuantities(old=>({...old,[p.asset]:value}))}
                  onSelect={checked=>setSellSelected(old=>checked?[...new Set([...old,p.asset])]:old.filter(id=>id!==p.asset))}
                  onReview={()=>beginReview('single',p.asset)} onOpenOrders={()=>openOrderCenter(p.asset)}
                  onRefreshQuote={()=>void loadPositionQuote(p,holdAprThreshold,true)}/>;
              })}
              {positions.length===0&&<tr><td colSpan={6} className="px-4 py-12 text-center text-sm text-slate-400">{emptyPositionsMessage}</td></tr>}
            </tbody>
           </>}
          </table>
        </div>
      </div>
    </main>
  );
}

function PositionQuotePanel({
  position,quoteState,sellTargetAprInput,sellTargetCustom,buyTargetAprInput,globalAprThreshold,
  orders,ordersReady,proposedQuantity,language,onSellTargetAprChange,onSellTargetReset,
  onBuyTargetAprChange,onPlanSell,onOpenOrders,onRefresh
}:{
  position:EnrichedPosition;quoteState?:QuoteState;sellTargetAprInput:string;sellTargetCustom:boolean;
  buyTargetAprInput:string;globalAprThreshold:number;orders:ClobOrder[]|null;ordersReady:boolean;
  proposedQuantity:string|undefined;language:Language;onSellTargetAprChange:(v:string)=>void;
  onSellTargetReset:()=>void;onBuyTargetAprChange:(v:string)=>void;
  onPlanSell:()=>void;onOpenOrders:()=>void;onRefresh:()=>void;
}){
  const en=language==="en";
  const [view,setView]=useState<"overview"|"buy">("overview");
  const quote=quoteState?.quote,loading=quoteState?.status==="loading";
  const decision=holdDecisionForPosition(position,globalAprThreshold);
  const low=decision==="consider_exit";
  const sell=getSellWorkspaceNumbers(position,quote??null,sellTargetAprInput,proposedQuantity,orders,ordersReady);
  const plan=sell.plan;
  const buyApr=parseTargetAprInput(buyTargetAprInput);
  const buyPlan=quote&&buyApr!==null?buildTargetAprPlan({
    targetAprPercent:buyApr,daysToSettle:quote.daysToSettle,bestBid:quote.bestBid,
    bestAsk:quote.bestAsk,tickSize:quote.tickSize
  }):null;
  const price=(value:number|null|undefined)=>formatMarketPercentForTick(value??null,quote?.tickSize??null);
  const orderCount=ordersReady?(orders??[]).filter(o=>o.asset_id===position.asset&&o.side==="SELL").length:null;
  return <section aria-label={en?"Position details":"仓位详情"} className="ui-position-detail p-4 sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h4 className="text-sm font-bold text-slate-100">{en?"Position detail · APR & SELL":"仓位详情 · APR 与 SELL 工作台"}</h4>
        <p className="mt-1 text-xs leading-5 text-slate-400">{en?
          "One expanded card; all prices are estimates and signing still requires separate live review.":
          "只需展开一次；全部价格仅供参考，下单仍须独立实时审核与签名。"}</p>
      </div>
      <button type="button" onClick={onRefresh} disabled={loading} className="ui-button-secondary px-3 py-2 text-xs disabled:cursor-wait">
        <RefreshCw className={"h-3.5 w-3.5 "+(loading?"animate-spin motion-reduce:animate-none":"")} aria-hidden="true"/>
        {en?"Refresh book":"刷新盘口"}
      </button>
    </header>
    <div role="group" aria-label={en?"Position detail view":"仓位详情视图"} className="ui-segmented mt-4">
      <button type="button" aria-pressed={view==="overview"} onClick={()=>setView("overview")} className="px-3 py-1.5 text-xs">
        {en?"Hold & SELL":"持有与 SELL"}
      </button>
      <button type="button" aria-pressed={view==="buy"} onClick={()=>setView("buy")} className="px-3 py-1.5 text-xs">
        {en?"BUY maker analysis":"BUY 侧分析"}
      </button>
    </div>

    {view==="overview"?<>
      <div className="ui-detail-metrics mt-4 grid grid-cols-2 lg:grid-cols-4">
        <div className="ui-detail-metric px-3 py-3">
          <p className="text-[11px] text-slate-400">{en?"Combined hold APR":"综合持有 APR"}</p>
          <p className={"mt-1 ui-number text-xl font-bold "+(low?"text-amber-300":"text-emerald-300")}>{formatPercent(position.holdApr,2)}</p>
          <p className="mt-1 text-[11px] text-slate-500">{en?"Watch threshold":"警报阈值"} {globalAprThreshold}%</p>
        </div>
        <div className="ui-detail-metric px-3 py-3">
          <p className="text-[11px] text-slate-400">Mark APR</p>
          <p className="mt-1 ui-number text-xl font-bold text-slate-100">{formatPercent(position.markApr,2)}</p>
          <p className="mt-1 text-[11px] text-slate-500">{en?"Excludes rewards":"不含持有奖励"}</p>
        </div>
        <div className="ui-detail-metric px-3 py-3">
          <p className="text-[11px] text-slate-400">{en?"Holding reward APR":"持有奖励 APR"}</p>
          <p className="mt-1 ui-number text-xl font-bold text-slate-100">{position.holdingRewardEligible===true&&position.holdingRewardApr>0?
            formatPercent(position.holdingRewardApr,2):position.holdingRewardEligible===false?"0.00%":"—"}</p>
          <p className="mt-1 text-[11px] text-slate-500">{position.holdingRewardEligible===true?
            (en?"Eligible · subject to change":"当前符合资格 · 奖励可变"):position.holdingRewardEligible===false?
            (en?"Not eligible":"不符合资格"):(en?"Eligibility unverified":"奖励资格待核实")}</p>
        </div>
        <div className="ui-detail-metric px-3 py-3">
          <p className="text-[11px] text-slate-400">{en?"Time to settlement":"距预计结算"}</p>
          <p className="mt-1 ui-number text-xl font-bold text-slate-100">
            {Number.isFinite(position.daysToSettle)?Math.max(0,position.daysToSettle).toFixed(1)+"d":"—"}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">{position.endDate??(en?"Date unverified":"日期待核实")}</p>
        </div>
      </div>
      <div className="ui-conditional-line mt-3" title={en?"Conditional on this Outcome paying $1, excluding fees and rewards.":"以该方向每份最终兑付 $1 为条件，不含费用或奖励。"}>
        <span>ROI <strong>{formatPercent(position.holdRoi,2)}</strong></span><span>Mark APY <strong>{formatPercent(position.markApy,2)}</strong></span><span>{en?"Conditional gain":"条件剩余收益"} <strong>{formatUsd(position.expectedProfit)}</strong></span>
      </div>
      <p role="status" className={"mt-3 rounded-xl border px-3 py-2.5 text-xs leading-5 "+(low?
        "border-amber-500/30 bg-amber-950/20 text-amber-200":decision==="continue_holding"?
        "border-emerald-500/20 bg-emerald-950/10 text-emerald-200":
        "border-slate-700/40 bg-slate-900/40 text-slate-400")}>
        {decision==="consider_exit"?(en?"Combined hold APR is below the watch threshold: consider an exit, but no order is triggered.":
          "综合持有 APR 已达到或低于阈值：建议评估是否退出，不会自动挂单。"):
         decision==="continue_holding"?(en?"Combined hold APR is above your watch threshold.":"综合 APR 高于警报阈值，暂未触发退出评估。"):
         (en?"Combined APR unavailable; no exit suggestion.":"综合 APR 暂不可用，不作退出判断。")}
      </p>
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="ui-inset p-4">
          <h5 className="text-xs font-bold text-slate-100">{en?"Live order book":"实时盘口"}</h5>
          {quote?<div className="mt-3 grid grid-cols-2 gap-3">
            <div><p className="text-[11px] text-slate-500">{en?"Best bid":"买一"}</p>
              <p className="mt-1 ui-number text-lg font-bold text-emerald-300">{price(quote.bestBid)}</p>
              <p className="text-[11px] text-slate-400">APR {formatPercent(quote.bestBidApr,2)}</p></div>
            <div><p className="text-[11px] text-slate-500">{en?"Best ask":"卖一"}</p>
              <p className="mt-1 ui-number text-lg font-bold text-rose-300">{price(quote.bestAsk)}</p>
              <p className="text-[11px] text-slate-400">APR {formatPercent(quote.bestAskApr,2)}</p></div>
          </div>:<p className="mt-3 text-xs text-slate-400">{loading?(en?"Loading order book…":"正在读取盘口…"):
            quoteState?.status==="error"?quoteState.error:(en?"Waiting for quote":"等待盘口报价")}</p>}
          <p className="mt-3 text-[11px] text-slate-500">
            {en?"Tick":"最小价位"} {quote?.tickSize??"—"} · {quote?.orderBookAvailable?(en?"Live book":"实时盘口"):(en?"Unverified":"盘口未核实")}
          </p>
          {quote?.note&&<p className="mt-2 text-[11px] text-amber-300">{quote.note}</p>}
        </div>
        <div className="ui-inset space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h5 className="text-xs font-bold text-slate-100">{en?"SELL planning · DRY RUN":"SELL 规划 · 模拟"}</h5>
            <span className="ui-pill ui-pill-accent">{en?"Mark basis":"Mark 定价"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={"detail-sell-"+position.asset} className="text-xs text-slate-300">{en?"Target Mark APR":"目标 Mark APR"}</label>
            <input id={"detail-sell-"+position.asset} type="number" min="0.1" max="10000" step="0.1" inputMode="decimal"
              aria-label={en?"SELL target Mark APR":"SELL 目标 Mark APR"} value={sellTargetAprInput}
              onChange={e=>onSellTargetAprChange(e.target.value)}
              className={"ui-input w-24 px-2 py-1.5 ui-number text-sm "+(sell.validApr?"":"border-amber-400")}/>
            <span className="text-xs text-slate-400">%</span>
            {sellTargetCustom?<button type="button" onClick={onSellTargetReset} className="text-[11px] text-cyan-300 underline underline-offset-2">
              {en?"Reset to global":"恢复全局"} {globalAprThreshold}%</button>:
              <span className="text-[11px] text-slate-500">{en?"Following global":"跟随全局"} {globalAprThreshold}%</span>}
          </div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div><p className="text-[11px] text-slate-500">{en?"Indicative SELL limit":"SELL 参考限价"}</p>
              <p className="mt-1 ui-number text-2xl font-bold text-cyan-200">{price(plan?.proposedLimitPrice)}</p></div>
            <p className="text-right text-[11px] text-slate-400">{en?"APR at limit":"限价 Mark APR"}{" "}
              {plan?.priceAtLimitAprPercent===null||plan?.priceAtLimitAprPercent===undefined?"—":plan.priceAtLimitAprPercent.toFixed(2)+"%"}</p>
          </div>
          {plan?.status==="would_cross"&&<p className="text-[11px] text-amber-300">
            {en?"Proposed price may cross the bid; Post-Only recheck required.":"建议价可能吃单；实际审核将复核 Post-Only。"}
          </p>}
          <p className="text-[11px] text-slate-500">
            {en?"Held":"持有"} {position.size.toLocaleString(undefined,{maximumFractionDigits:6})}
            {" · "}{en?"Open SELL":"已有 SELL"} {sell.openSell===null?"—":sell.openSell.toLocaleString(undefined,{maximumFractionDigits:6})}
            {" · "}{en?"Proposed":"拟卖"} {sell.normalized===null?"—":sell.normalized.toLocaleString(undefined,{maximumFractionDigits:2})}
          </p>
          {orderCount!==null&&orderCount>0&&<button type="button" onClick={onOpenOrders}
            className="text-[11px] text-amber-300 underline underline-offset-2">
            {en?"View "+orderCount+" open SELL orders":"查看 "+orderCount+" 笔已有 SELL 挂单"}</button>}
          <p className="text-[11px] leading-5 text-slate-500">{en?
            "SELL limit is priced using Mark APR only; holding rewards are not guaranteed proceeds.":
            "SELL 限价只按 Mark APR 计算；奖励仅供持有决策参考，不保证未来收入。"}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-[11px] leading-5 text-slate-500">{en?
          "Prices and shares are simulations. A fresh CLOB, Safe and order review is always required.":
          "以上均为模拟值。真实卖单仍须重新检查盘口、Safe、可卖份额和订单条件。"}</p>
        <button type="button" onClick={onPlanSell} className="ui-button-trade-outline px-4 py-2 text-xs">
          {en?"Open SELL planning →":"进入 SELL 规划 →"}</button>
      </div>
    </>:<div className="ui-inset mt-4 p-4">
      <h5 className="text-sm font-semibold text-slate-100">{en?"Advanced BUY maker analysis · read only":"BUY 侧 Maker 高级分析 · 只读"}</h5>
      <p className="mt-1 text-xs leading-5 text-slate-400">{en?
        "BUY target APR is independent from SELL pricing; editing it never changes pending or LIVE SELL orders.":
        "BUY 目标 APR 独立保存；调整不会修改 SELL 价格、审核单或已有挂单。"}</p>
      <div className="mt-3 flex items-center gap-2">
        <label htmlFor={"buy-target-"+position.asset} className="text-xs text-slate-300">{en?"BUY target APR":"BUY 目标 APR"}</label>
        <input id={"buy-target-"+position.asset} type="number" min="0" max="10000" step="0.1" inputMode="decimal"
          aria-label={en?"Independent BUY target APR":"独立 BUY 目标 APR"} value={buyTargetAprInput}
          onChange={e=>onBuyTargetAprChange(e.target.value)} className="ui-input w-24 px-2 py-2 ui-number text-sm"/>
        <span className="text-xs text-slate-400">%</span>
      </div>
      {quote&&buyPlan?<TargetAprPlanPanel plan={buyPlan} tickSize={quote.tickSize} language={language}/>:
        <p className="mt-3 text-xs text-slate-400">{buyApr===null?(en?"Enter a valid BUY APR.":"请输入有效的 BUY APR。"):
          (en?"Awaiting verified quote / settlement date.":"盘口或结算日期尚未核实。")}</p>}
      <p className="mt-3 text-[11px] leading-5 text-slate-500">{en?
        "No BUY orders are sent; returns assume resolution at $1 and exclude fees.":
        "不会提交 BUY 订单。理论收益假设该 Outcome 以 $1 结算，且未计手续费。"}</p>
    </div>}
  </section>;
}

function TargetAprPlanPanel({
  plan,
  tickSize,
  language,
}: {
  plan: NonNullable<ReturnType<typeof buildTargetAprPlan>>;
  tickSize: number | null;
  language: Language;
}) {
  const isEnglish = language === "en";
  const status = plan.bestBidMeetsTarget === true
    ? {
        label: isEnglish ? "Best bid meets target" : "当前买一满足目标 APR",
        detail: isEnglish ? "Join the current best bid as a maker." : "建议以当前买一作为 Maker 挂价。",
        className: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
      }
    : plan.bestBidMeetsTarget === false
      ? {
          label: isEnglish ? "Best bid is below target yield" : "当前买一 APR 未达到目标",
          detail: isEnglish ? "Use the lower target-APR price as a maker bid." : "建议降低挂价至目标 APR 对应价格。",
          className: "border-amber-500/25 bg-amber-500/10 text-amber-300",
        }
      : {
          label: isEnglish ? "No best bid available" : "当前暂无买一",
          detail: isEnglish ? "The suggestion uses the target APR and best ask only." : "建议价仅根据目标 APR 与卖一计算。",
          className: "border-slate-700 bg-slate-900/70 text-slate-300",
        };

  return (
    <div className="mt-3 grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
      <TargetAprMetric
        label={isEnglish ? "Target probability" : "目标 APR 对应概率"}
        value={formatMarketPercentForTick(plan.targetPrice, tickSize)}
      />
      <TargetAprMetric
        label={isEnglish ? "Suggested maker bid" : "Maker 建议挂价"}
        value={formatMarketPercentForTick(plan.suggestedMakerBuyPrice, tickSize)}
        supportingValue={isEnglish
          ? `APR ${formatPercent(plan.suggestedMakerApr, 2)}`
          : `对应 APR ${formatPercent(plan.suggestedMakerApr, 2)}`}
      />
      <div className={`rounded-lg border px-3 py-2.5 ${status.className}`}>
        <div className="text-xs font-bold">{status.label}</div>
        <div className="mt-1 text-xs leading-relaxed opacity-80">{status.detail}</div>
      </div>
    </div>
  );
}

function TargetAprMetric({
  label,
  value,
  supportingValue,
}: {
  label: string;
  value: string;
  supportingValue?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/55 px-3 py-2.5">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className="mt-1 ui-number text-lg font-semibold text-cyan-300">{value}</div>
      {supportingValue ? <div className="mt-1 text-xs text-slate-400">{supportingValue}</div> : null}
    </div>
  );
}

function formatSignedPercent(value: number | null | undefined, isEnglish: boolean): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return isEnglish ? "Unavailable" : "暂不可用";
  return `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`;
}

function formatAnnualizedPercent(value: number | null | undefined, isEnglish: boolean): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return isEnglish ? "Unavailable" : "暂不可用";
  return `${(value * 100).toFixed(2)}%`;
}

function formatHistoryChange(
  rate: number | null | undefined,
  balanceChange: number | null | undefined,
  isEnglish: boolean,
  annualizedRate?: number | null,
): string {
  if (typeof balanceChange !== "number" || !Number.isFinite(balanceChange)) {
    return isEnglish ? "Unavailable" : "暂不可用";
  }
  const percent = formatSignedPercent(rate, isEnglish);
  const amount = `${balanceChange >= 0 ? "+" : "-"}$${formatNumber(Math.abs(balanceChange))}`;
  if (percent === "暂不可用" || percent === "Unavailable") return isEnglish?amount+" (return unavailable)":amount+"（收益率不可用）";
  if (typeof annualizedRate !== "number" || !Number.isFinite(annualizedRate)) {
    return isEnglish ? `${amount} (${percent})` : `${amount}（${percent}）`;
  }
  const annualized = formatAnnualizedPercent(annualizedRate, isEnglish);
  return isEnglish
    ? `${amount} (${percent})\nAnnualized: ${annualized}`
    : `${amount}（${percent}）\n年化：${annualized}`;
}

function HistoryMetric({
  label,
  value,
  icon,
  tooltip,
  note,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tooltip?: string;
  note?: string;
}) {
  const [mainValue, annualizedValue] = value.split("\n");
  const isNegative = mainValue.startsWith("-");
  const isPending =
    mainValue === "暂不可用" ||
    mainValue === "Unavailable" ||
    mainValue === "等待查询" ||
    mainValue === "No data yet";
  return (
    <div className="ui-history-metric" title={tooltip}>
      <div className="ui-metric-label flex items-center justify-between gap-2">
        {label}
        {icon}
      </div>
      <div
        className={`ui-number ui-history-value mt-1.5 ${
          isPending ? "text-slate-500" : isNegative ? "text-rose-400" : "text-emerald-400"
        }`}
      >
        <span className="block">{mainValue}</span>
        {annualizedValue && <span className="mt-1 block text-xs font-medium text-slate-400">{annualizedValue}</span>}
        {note && <span className="mt-1 block text-xs font-medium text-slate-400">{note}</span>}
      </div>
    </div>
  );
}

// Summary Card sub-component for metrics overview
// 看板统计卡片子组件



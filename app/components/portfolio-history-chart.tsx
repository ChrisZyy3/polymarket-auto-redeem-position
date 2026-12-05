"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { CalendarDays, LineChart } from "lucide-react";

import { CardToggle } from "@/app/components/card-toggle";
import { useCardExpanded } from "@/app/components/collapsible-card";
import type { PortfolioSnapshot } from "@/lib/portfolio-history";
import { getPortfolioChartViewport, formatPortfolioAxisMoney } from "@/lib/portfolio-chart-layout";

type Range = 30 | 90 | "all";
type Language = "zh" | "en";

function money(value: number): string {
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
}

function shortDate(value: string, language: Language): string {
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "zh-CN", {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

export function PortfolioHistoryChart({
  snapshots,
  language,
  cardId = "portfolio.history-chart",
}: {
  snapshots: PortfolioSnapshot[];
  language: Language;
  cardId?: string;
}) {
  const isEnglish = language === "en";
  const [range, setRange] = useState<Range>(30);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [isExpanded, setIsExpanded] = useCardExpanded(cardId,false);
  const plotRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(() => getPortfolioChartViewport());
  const {width: WIDTH, height: HEIGHT, padding: PADDING, compact} = viewport;

  const visible = useMemo(() => {
    if (range === "all" || snapshots.length === 0) return snapshots;
    const latestMs = Date.parse(snapshots.at(-1)!.recordedAt);
    const cutoff = latestMs - range * 24 * 60 * 60 * 1000;
    return snapshots.filter((snapshot) => Date.parse(snapshot.recordedAt) >= cutoff);
  }, [range, snapshots]);

  const hasVisible = visible.length > 0;
  useLayoutEffect(() => {
    const element = plotRef.current;
    if (!isExpanded || !element) return;
    const measure = () => {
      const next = getPortfolioChartViewport(element.clientWidth, element.clientHeight);
      setViewport(previous => previous.width === next.width && previous.height === next.height ? previous : next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isExpanded, hasVisible]);
  const chart = useMemo(() => {
    if (visible.length === 0) return null;
    const values = visible.map((snapshot) => snapshot.totalBalance);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const span = Math.max(rawMax - rawMin, Math.max(rawMax * 0.02, 1));
    const min = Math.max(0, rawMin - span * 0.15);
    const max = rawMax + span * 0.15;
    const plotWidth = WIDTH - PADDING.left - PADDING.right;
    const plotHeight = HEIGHT - PADDING.top - PADDING.bottom;
    const points = visible.map((snapshot, index) => ({
      x:
        visible.length === 1
          ? PADDING.left + plotWidth / 2
          : PADDING.left + (index / (visible.length - 1)) * plotWidth,
      y: PADDING.top + ((max - snapshot.totalBalance) / (max - min)) * plotHeight,
    }));
    return { min, max, points };
  }, [visible, viewport]);

  const activeIndex = Math.min(Math.max(0, selectedIndex ?? visible.length - 1), visible.length - 1);
  const selected = visible[activeIndex];

  // Roving tabindex refs so keyboard users can arrow through data points
  // 通过 ref 数组实现 roving tabindex，键盘用户可用方向键遍历数据点
  const pointRefs = useRef<Array<SVGCircleElement | null>>([]);

  function moveSelection(step: number | "first" | "last") {
    if (visible.length === 0) return;
    const current = activeIndex;
    const next =
      step === "first"
        ? 0
        : step === "last"
          ? visible.length - 1
          : Math.min(visible.length - 1, Math.max(0, current + step));
    setSelectedIndex(next);
    pointRefs.current[next]?.focus();
  }

  function handlePointKeyDown(event: ReactKeyboardEvent<SVGCircleElement>) {
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        moveSelection(-1);
        break;
      case "ArrowRight":
        event.preventDefault();
        moveSelection(1);
        break;
      case "Home":
        event.preventDefault();
        moveSelection("first");
        break;
      case "End":
        event.preventDefault();
        moveSelection("last");
        break;
    }
  }

  function formatPointLabel(snapshot: PortfolioSnapshot, isEnglish: boolean): string {
    const date = new Date(snapshot.recordedAt).toLocaleString(isEnglish ? "en-US" : "zh-CN");
    return isEnglish
      ? `${date}, portfolio value ${money(snapshot.totalBalance)}`
      : `${date}，总资产 ${money(snapshot.totalBalance)}`;
  }

  return (
    <section className="ui-surface ui-history-chart min-w-0" aria-labelledby="portfolio-history-title">
      <div className={`${isExpanded ? "mb-3" : ""} flex flex-wrap items-start justify-between gap-3`}>
        <div>
          <h2 id="portfolio-history-title" className="ui-section-title flex items-center gap-2">
            <LineChart aria-hidden="true" className="h-5 w-5 text-cyan-400" />
            {isEnglish ? "Portfolio history" : "总资产历史曲线"}
          </h2>
          {!isExpanded && snapshots.length>0 && <p className="ui-card-summary ui-number mt-1">{money(snapshots.at(-1)!.totalBalance)}</p>}
          {isExpanded && (
            <p className="mt-1 text-xs text-slate-500">
              {isEnglish
                ? "Raw asset balance includes deposits and withdrawals; this is not an investment-return chart."
                : "总资产包含持仓市值和可用余额，也包含充值提现；此曲线不是投资收益曲线。"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {isExpanded && (
          <div role="group" className="ui-segmented self-start" aria-label={isEnglish ? "Time range" : "曲线时间范围"}>
            {([30, 90, "all"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setRange(value);
                  setSelectedIndex(null);
                }}
                aria-pressed={range === value}
                className={`min-w-14 rounded-lg px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  range === value
                    ? "bg-slate-700 text-white"
                    : "text-slate-500 hover:text-slate-200"
                }`}
              >
                {value === "all" ? (isEnglish ? "All" : "全部") : isEnglish ? `${value} days` : `${value} 天`}
              </button>
            ))}
          </div>
        )}
          <CardToggle expanded={isExpanded} onToggle={() => setIsExpanded(value => !value)} controls="portfolio-history-content" label={isEnglish ? "portfolio history" : "总资产历史曲线"} language={language} />
        </div>
      </div>

      <div id="portfolio-history-content" className="ui-collapse-body" hidden={!isExpanded}>
      {isExpanded && (chart ? (
        <div className="ui-chart-body">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <CalendarDays className="h-4 w-4" />
              {selected ? new Date(selected.recordedAt).toLocaleString(isEnglish ? "en-US" : "zh-CN") : ""}
            </div>
            <div className="text-right" aria-live="polite">
              <div className="ui-number text-xl font-semibold text-slate-100">
                {selected ? money(selected.totalBalance) : "--"}
              </div>
              {selected && (
                <div className="text-[11px] text-slate-500">
                  {isEnglish ? "Positions" : "持仓"} {money(selected.positionsValue)} · {isEnglish ? "Available" : "可用"} {money(selected.availableBalance)}
                </div>
              )}
            </div>
          </div>
          <div ref={plotRef} className="ui-chart-plot w-full">
            <svg
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              className="h-full w-full overflow-visible"
              role="group"
              aria-label={isEnglish
                ? `Portfolio value changed from ${money(visible[0].totalBalance)} to ${money(visible.at(-1)!.totalBalance)}`
                : `总资产从 ${money(visible[0].totalBalance)} 变化至 ${money(visible.at(-1)!.totalBalance)}`}
              onMouseLeave={() => setSelectedIndex(null)}
            >
              {[0, 0.5, 1].map((ratio) => {
                const y = PADDING.top + ratio * (HEIGHT - PADDING.top - PADDING.bottom);
                const value = chart.max - ratio * (chart.max - chart.min);
                return (
                  <g key={ratio}>
                    <line x1={PADDING.left} x2={WIDTH - PADDING.right} y1={y} y2={y} stroke="var(--ui-line)" strokeWidth="1" />
                    <text x={PADDING.left - 10} y={y + 4} fill="var(--ui-muted)" fontSize="11" textAnchor="end">
                      {formatPortfolioAxisMoney(value, compact)}
                    </text>
                  </g>
                );
              })}
              {(() => {
                // Crosshair tracking the selected data point / 跟随选中数据点的十字准线
                const crossPoint = chart.points[activeIndex];
                if (!crossPoint) return null;
                return (
                  <line
                    x1={crossPoint.x}
                    x2={crossPoint.x}
                    y1={PADDING.top}
                    y2={HEIGHT - PADDING.bottom}
                    stroke="var(--ui-line-strong)"
                    strokeWidth="1"
                    strokeDasharray="4 4"
                  />
                );
              })()}
              {chart.points.length > 1 && (
                <path
                  d={`${chart.points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ")} L${chart.points.at(-1)!.x},${HEIGHT - PADDING.bottom} L${chart.points[0].x},${HEIGHT - PADDING.bottom} Z`}
                  fill="var(--ui-chart)"
                  fillOpacity="0.08"
                />
              )}
              <polyline
                points={chart.points.map((point) => `${point.x},${point.y}`).join(" ")}
                fill="none"
                stroke="var(--ui-chart)"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {chart.points.map((point, index) => {
                const snapshot = visible[index];
                const isSelected = index === activeIndex;
                return (
                  <g key={snapshot.recordedAt}>
                    {/* Large transparent hit area for mouse and touch / 鼠标与触屏共用的透明热区 */}
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r="14"
                      fill="transparent"
                      onMouseEnter={() => setSelectedIndex(index)}
                      onPointerDown={() => setSelectedIndex(index)}
                    />
                    {isSelected && (
                      <circle cx={point.x} cy={point.y} r="9" fill="none" stroke="var(--ui-chart)" strokeWidth="1.5" opacity="0.5" />
                    )}
                    {/* Focusable data point: roving tabindex + arrow key navigation
                        可聚焦数据点：roving tabindex 配合方向键、Home/End 导航 */}
                    <circle
                      ref={(el) => { pointRefs.current[index] = el; }}
                      cx={point.x}
                      cy={point.y}
                      r={isSelected ? 5 : 3}
                      fill="var(--ui-surface)"
                      stroke="var(--ui-chart)"
                      strokeWidth="2"
                      tabIndex={isSelected ? 0 : -1}
                      role="button"
                      aria-label={formatPointLabel(snapshot, isEnglish)}
                      onFocus={() => setSelectedIndex(index)}
                      onKeyDown={handlePointKeyDown}
                      className="cursor-pointer focus:outline-none focus-visible:stroke-sky-300"
                    >
                      <title>{formatPointLabel(snapshot, isEnglish)}</title>
                    </circle>
                  </g>
                );
              })}
              <text x={PADDING.left} y={HEIGHT - 10} fill="var(--ui-muted)" fontSize="11">
                {shortDate(visible[0].recordedAt, language)}
              </text>
              <text x={WIDTH - PADDING.right} y={HEIGHT - 10} fill="var(--ui-muted)" fontSize="11" textAnchor="end">
                {shortDate(visible.at(-1)!.recordedAt, language)}
              </text>
            </svg>
          </div>
        </div>
      ) : (
        <div className="ui-chart-empty flex items-center justify-center px-4 text-center text-sm leading-6 text-slate-400">
          {isEnglish
            ? "No history yet. The chart starts after the first scheduled snapshot."
            : "暂无历史快照。定时任务首次成功执行后，资产曲线会从当天开始记录。"}
        </div>
      ))}
      </div>
    </section>
  );
}

"use client";
import { Info } from "lucide-react";

export function SummaryCard({label, value, icon, tooltip, primary = false}: {
  label: string; value: string | number; icon?: React.ReactNode; tooltip?: string; primary?: boolean;
}) {
  return (
    <div className="ui-stat-card ui-kpi-cell" data-primary={primary}>
      <div className="ui-metric-label ui-kpi-label flex min-w-0 items-center gap-1.5">
        {icon && <span className="ui-kpi-icon shrink-0">{icon}</span>}
        <span className="min-w-0 flex-1">{label}</span>
        {tooltip && <details className="ui-kpi-info shrink-0"
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.open = false;
          }}
          onKeyDown={event => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.preventDefault();
              event.currentTarget.open = false;
            }
          }}>
          <summary aria-label={`${label}: ${tooltip}`} className="ui-icon-button" title={label}><Info aria-hidden="true" className="h-3.5 w-3.5" /></summary>
          <p className="ui-kpi-tooltip">{tooltip}</p>
        </details>}
      </div>
      <div className="ui-kpi-value-row mt-2 min-w-0"><span className="ui-number ui-kpi-value">{value}</span></div>
    </div>
  );
}


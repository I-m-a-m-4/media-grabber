"use client";

import { useMemo, useState } from "react";
import { DailyGrowthItem, GrowthSummary } from "../lib/firebase";

type MetricKey = "newUsers" | "totalUsers" | "activeUsers" | "exports" | "returningActive";
type PlatformFilter = "all" | "desktop" | "web";
type ChartStyle = "area" | "bars" | "dual";
type RangeWindow = 7 | 14 | 30 | 60 | 90 | 999;

export default function GrowthAnalyticsPanel({
  dailyGrowth,
  growthSummary,
  totalUsers,
  adminTheme,
}: {
  dailyGrowth: DailyGrowthItem[];
  growthSummary: GrowthSummary;
  totalUsers: number;
  adminTheme: "dark" | "light";
}) {
  const [metric, setMetric] = useState<MetricKey>("newUsers");
  const [windowDays, setWindowDays] = useState<RangeWindow>(30);
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("area");
  const [showTrendline, setShowTrendline] = useState<boolean>(true);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [showTable, setShowTable] = useState<boolean>(false);

  const series = useMemo(() => {
    const all = dailyGrowth || [];
    if (windowDays === 999) return all;
    return all.slice(-windowDays);
  }, [dailyGrowth, windowDays]);

  const getMetricValue = (d: DailyGrowthItem, m: MetricKey): number => {
    if (m === "newUsers") {
      return platform === "desktop" ? d.newDesktop : platform === "web" ? d.newWeb : d.newUsers;
    }
    if (m === "totalUsers") {
      return platform === "desktop" ? d.totalDesktop : platform === "web" ? d.totalWeb : d.totalUsers;
    }
    if (m === "activeUsers") {
      return platform === "desktop" ? d.activeDesktop : platform === "web" ? d.activeWeb : d.activeUsers;
    }
    if (m === "exports") {
      return platform === "desktop" ? d.exportsDesktop : platform === "web" ? d.exportsWeb : d.exports;
    }
    return d.returningActive;
  };

  // Compute rolling 7D average for the active platform filter
  const rolling7dSeries = useMemo(() => {
    return series.map((_, idx) => {
      const start = Math.max(0, idx - 6);
      let sum = 0;
      for (let j = start; j <= idx; j++) {
        sum += getMetricValue(series[j], metric);
      }
      return Math.round((sum / (idx - start + 1)) * 10) / 10;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, metric, platform]);

  const values = series.map((d) => getMetricValue(d, metric));
  const secondaryValues = series.map((d) => getMetricValue(d, "activeUsers"));

  const maxVal = Math.max(
    ...values,
    ...(chartStyle === "dual" ? secondaryValues : []),
    ...(showTrendline && metric !== "totalUsers" ? rolling7dSeries : []),
    1
  );
  const minVal = metric === "totalUsers" && values.length > 0 ? Math.min(...values) : 0;
  const span = Math.max(maxVal - minVal, 1);

  // Much larger, high-resolution SVG dimensions
  const svgW = 1120;
  const svgH = 340;
  const padL = 52;
  const padR = 24;
  const padT = 26;
  const padB = 42;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const points = series.map((d, idx) => {
    const x = series.length > 1 ? padL + (idx / (series.length - 1)) * plotW : padL + plotW / 2;
    const val = values[idx];
    const y = padT + plotH - ((val - minVal) / span) * plotH;
    const avgVal = rolling7dSeries[idx] ?? 0;
    const avgY = padT + plotH - ((avgVal - minVal) / span) * plotH;
    const secVal = secondaryValues[idx] ?? 0;
    const secY = padT + plotH - ((secVal - minVal) / span) * plotH;
    return { x, y, avgY, avgVal, secVal, secY, item: d, val };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";
  const trendPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.avgY.toFixed(1)}`)
    .join(" ");
  const dualSecondaryPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.secY.toFixed(1)}`)
    .join(" ");

  const metricColor =
    metric === "newUsers"
      ? "#10b981"
      : metric === "totalUsers"
      ? "#ff6600"
      : metric === "activeUsers"
      ? "#3b82f6"
      : metric === "exports"
      ? "#a855f7"
      : "#06b6d4";

  // Period-specific derived KPIs
  const periodSum = values.reduce((a, b) => a + b, 0);
  const periodAvg = values.length > 0 ? periodSum / values.length : 0;
  const periodPeak = points.reduce(
    (best, cur) => (cur.val > best.val ? cur : best),
    points[0] || { val: 0, item: { label: "N/A", date: "" } }
  );

  const gs = growthSummary;
  const todayDelta = gs.newToday - gs.newYesterday;
  const activeHover = hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;
  const prevHoverVal =
    hoveredIdx !== null && hoveredIdx > 0 ? points[hoveredIdx - 1]?.val ?? 0 : null;
  const hoverDelta = activeHover && prevHoverVal !== null ? activeHover.val - prevHoverVal : null;

  const dowStats = gs.dayOfWeekStats || [];
  const maxDow = Math.max(...dowStats.map((d) => d.avgNew), 1);
  const bestDow = dowStats.reduce(
    (best, cur) => (cur.avgNew > best.avgNew ? cur : best),
    dowStats[0] || { day: "—", avgNew: 0, totalNew: 0 }
  );

  function exportCsv() {
    const header = [
      "Date",
      "NewUsers",
      "NewDesktop",
      "NewWeb",
      "TotalUsers",
      "ActiveUsers",
      "ReturningActive",
      "Exports",
      "Rolling7dAvg",
    ];
    const rows = series.map((d) => [
      d.date,
      d.newUsers,
      d.newDesktop,
      d.newWeb,
      d.totalUsers,
      d.activeUsers,
      d.returningActive,
      d.exports,
      d.rolling7dAvg,
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `media-grabber-growth-${windowDays === 999 ? "all" : `${windowDays}d`}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const labelStep =
    series.length <= 14
      ? 1
      : series.length <= 30
      ? 3
      : series.length <= 60
      ? 6
      : 10;

  return (
    <div className="card" style={{ padding: "1.75rem", marginBottom: "2rem" }}>
      {/* Header + Action Controls */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "1rem",
          marginBottom: "1.25rem",
        }}
      >
        <div>
          <h3 style={{ fontSize: "1.35rem", fontWeight: "800", margin: 0, display: "flex", alignItems: "center", gap: "0.5rem" }}>
            📈 Growth Rate &amp; Daily Trajectory
          </h3>
          <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "0.25rem", marginBottom: 0 }}>
            Full acquisition velocity, platform segmentation, 7-day moving average, 30-day forecast, and weekday patterns.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            onClick={() => setShowTable((v) => !v)}
            className="secondary-btn"
            style={{ padding: "0.38rem 0.75rem", fontSize: "0.78rem" }}
          >
            {showTable ? "Hide Daily Table" : "📋 Daily Table"}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="secondary-btn"
            style={{ padding: "0.38rem 0.75rem", fontSize: "0.78rem" }}
          >
            ⬇️ Export CSV
          </button>
        </div>
      </div>

      {/* Comprehensive Filter Bar (Metric • Range • Platform • Chart Style • Trendline) */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.65rem",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.85rem 1rem",
          borderRadius: "12px",
          background: adminTheme === "light" ? "rgba(0,0,0,0.03)" : "rgba(255,255,255,0.03)",
          border: "1px solid var(--border-subtle)",
          marginBottom: "1.25rem",
        }}
      >
        {/* Metric Pills */}
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
          {(
            [
              { id: "newUsers", label: "New Users / Day", color: "#10b981" },
              { id: "totalUsers", label: "Cumulative Users", color: "#ff6600" },
              { id: "activeUsers", label: "Active Users (DAU)", color: "#3b82f6" },
              { id: "returningActive", label: "Returning DAU", color: "#06b6d4" },
              { id: "exports", label: "Exports / Day", color: "#a855f7" },
            ] as const
          ).map((tab) => {
            const active = metric === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMetric(tab.id)}
                style={{
                  padding: "0.38rem 0.78rem",
                  borderRadius: "8px",
                  fontSize: "0.78rem",
                  fontWeight: "700",
                  cursor: "pointer",
                  border: active ? `1px solid ${tab.color}` : "1px solid var(--border-subtle)",
                  background: active ? `${tab.color}22` : "transparent",
                  color: active ? tab.color : "var(--text-muted)",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Right Filter Controls: Platform + Range + Chart Style */}
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
          {/* Platform Filter */}
          <div style={{ display: "flex", borderRadius: "8px", overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
            {(
              [
                { id: "all", label: "All" },
                { id: "desktop", label: "💻 Desktop" },
                { id: "web", label: "🌐 Web" },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPlatform(p.id)}
                style={{
                  padding: "0.35rem 0.65rem",
                  fontSize: "0.74rem",
                  fontWeight: "700",
                  cursor: "pointer",
                  border: "none",
                  background: platform === p.id ? "rgba(59, 130, 246, 0.22)" : "transparent",
                  color: platform === p.id ? "#3b82f6" : "var(--text-muted)",
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Time Window Filter */}
          <div style={{ display: "flex", borderRadius: "8px", overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
            {(
              [
                { val: 7, label: "7D" },
                { val: 14, label: "14D" },
                { val: 30, label: "30D" },
                { val: 60, label: "60D" },
                { val: 90, label: "90D" },
                { val: 999, label: "All" },
              ] as const
            ).map((w) => (
              <button
                key={w.val}
                type="button"
                onClick={() => {
                  setWindowDays(w.val);
                  setHoveredIdx(null);
                }}
                style={{
                  padding: "0.35rem 0.6rem",
                  fontSize: "0.74rem",
                  fontWeight: "700",
                  cursor: "pointer",
                  border: "none",
                  background: windowDays === w.val ? "rgba(255, 102, 0, 0.22)" : "transparent",
                  color: windowDays === w.val ? "#ff6600" : "var(--text-muted)",
                }}
              >
                {w.label}
              </button>
            ))}
          </div>

          {/* Chart Style */}
          <div style={{ display: "flex", borderRadius: "8px", overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
            {(
              [
                { id: "area", label: "📈 Area" },
                { id: "bars", label: "📊 Bars" },
                { id: "dual", label: "⚡ Dual" },
              ] as const
            ).map((cs) => (
              <button
                key={cs.id}
                type="button"
                onClick={() => setChartStyle(cs.id)}
                style={{
                  padding: "0.35rem 0.6rem",
                  fontSize: "0.74rem",
                  fontWeight: "700",
                  cursor: "pointer",
                  border: "none",
                  background: chartStyle === cs.id ? "rgba(16, 185, 129, 0.2)" : "transparent",
                  color: chartStyle === cs.id ? "#10b981" : "var(--text-muted)",
                }}
              >
                {cs.label}
              </button>
            ))}
          </div>

          {metric !== "totalUsers" && (
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                fontSize: "0.75rem",
                color: "var(--text-muted)",
                cursor: "pointer",
                paddingLeft: "0.25rem",
              }}
            >
              <input
                type="checkbox"
                checked={showTrendline}
                onChange={(e) => setShowTrendline(e.target.checked)}
              />
              <span>7D Avg Line</span>
            </label>
          )}
        </div>
      </div>

      {/* 6 Comprehensive Growth KPI Cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
          gap: "0.85rem",
          marginBottom: "1.35rem",
        }}
      >
        <div style={{ padding: "0.95rem 1.05rem", borderRadius: "12px", background: "rgba(16, 185, 129, 0.08)", border: "1px solid rgba(16, 185, 129, 0.24)" }}>
          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>
            New Users Today
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem", marginTop: "0.25rem" }}>
            <span style={{ fontSize: "1.7rem", fontWeight: "800", color: "#10b981" }}>{gs.newToday}</span>
            <span style={{ fontSize: "0.75rem", fontWeight: "700", color: todayDelta >= 0 ? "#10b981" : "#f59e0b" }}>
              {todayDelta >= 0 ? `+${todayDelta}` : todayDelta} vs yest ({gs.newYesterday})
            </span>
          </div>
        </div>

        <div style={{ padding: "0.95rem 1.05rem", borderRadius: "12px", background: "rgba(59, 130, 246, 0.08)", border: "1px solid rgba(59, 130, 246, 0.24)" }}>
          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>
            7D Acquisition Pace
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "0.45rem", marginTop: "0.25rem" }}>
            <span style={{ fontSize: "1.7rem", fontWeight: "800", color: "#3b82f6" }}>{gs.avgNewPerDay.toFixed(1)}</span>
            <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>/day ({gs.newLast7d} in 7d)</span>
          </div>
        </div>

        <div style={{ padding: "0.95rem 1.05rem", borderRadius: "12px", background: "rgba(255, 102, 0, 0.08)", border: "1px solid rgba(255, 102, 0, 0.24)" }}>
          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>
            WoW &amp; 30D Growth
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem", marginTop: "0.25rem" }}>
            <span style={{ fontSize: "1.7rem", fontWeight: "800", color: gs.wowGrowthPct >= 0 ? "#10b981" : "#ef4444" }}>
              {gs.wowGrowthPct >= 0 ? "+" : ""}{gs.wowGrowthPct.toFixed(1)}%
            </span>
            <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
              vs {gs.newPrev7d} • 30D: {gs.newLast30d}
            </span>
          </div>
        </div>

        <div style={{ padding: "0.95rem 1.05rem", borderRadius: "12px", background: "rgba(6, 182, 212, 0.08)", border: "1px solid rgba(6, 182, 212, 0.24)" }}>
          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>
            Filtered ({windowDays === 999 ? "All" : `${windowDays}D`}) Total
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "0.45rem", marginTop: "0.25rem" }}>
            <span style={{ fontSize: "1.7rem", fontWeight: "800", color: "#06b6d4" }}>
              {metric === "totalUsers" ? (values[values.length - 1] ?? 0).toLocaleString() : periodSum.toLocaleString()}
            </span>
            <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
              {metric === "totalUsers" ? "end total" : `avg ${periodAvg.toFixed(1)}/d`}
            </span>
          </div>
        </div>

        <div style={{ padding: "0.95rem 1.05rem", borderRadius: "12px", background: "rgba(168, 85, 247, 0.08)", border: "1px solid rgba(168, 85, 247, 0.24)" }}>
          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>
            Peak Day ({windowDays === 999 ? "All" : `${windowDays}D`})
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "0.45rem", marginTop: "0.25rem" }}>
            <span style={{ fontSize: "1.7rem", fontWeight: "800", color: "#a855f7" }}>{periodPeak.val.toLocaleString()}</span>
            <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>on {periodPeak.item.label}</span>
          </div>
        </div>

        <div style={{ padding: "0.95rem 1.05rem", borderRadius: "12px", background: "rgba(245, 158, 11, 0.08)", border: "1px solid rgba(245, 158, 11, 0.24)" }}>
          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>
            30D Forecast &amp; Milestone
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "0.45rem", marginTop: "0.25rem" }}>
            <span style={{ fontSize: "1.7rem", fontWeight: "800", color: "#f59e0b" }}>
              {gs.projected30dUsers.toLocaleString()}
            </span>
            <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
              {gs.nextMilestone.target.toLocaleString()} in ~{gs.nextMilestone.etaDays ?? "—"}d
            </span>
          </div>
          <div style={{ width: "100%", height: "5px", background: "rgba(255,255,255,0.08)", borderRadius: "999px", marginTop: "0.4rem", overflow: "hidden" }}>
            <div style={{ width: `${gs.nextMilestone.pct}%`, height: "100%", background: "#f59e0b", borderRadius: "999px" }} />
          </div>
        </div>
      </div>

      {/* Main Big Interactive Chart */}
      <div
        style={{
          position: "relative",
          width: "100%",
          background: adminTheme === "light" ? "rgba(0,0,0,0.025)" : "rgba(0,0,0,0.28)",
          borderRadius: "14px",
          padding: "1rem 0.75rem 0.5rem",
          border: "1px solid var(--border-subtle)",
        }}
      >
        {/* Legend + Hover Inspector Bar */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.5rem",
            padding: "0 0.5rem 0.6rem",
            minHeight: "34px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "1rem", fontSize: "0.76rem", color: "var(--text-muted)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: metricColor }} />
              <strong style={{ color: "var(--text-main)" }}>
                {metric === "newUsers"
                  ? "New Users"
                  : metric === "totalUsers"
                  ? "Cumulative Users"
                  : metric === "activeUsers"
                  ? "Active Users (DAU)"
                  : metric === "returningActive"
                  ? "Returning DAU"
                  : "Exports"}
              </strong>
              {platform !== "all" && ` (${platform === "desktop" ? "Desktop" : "Web"})`}
            </span>
            {showTrendline && metric !== "totalUsers" && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                <span style={{ width: "14px", height: "2px", borderTop: "2px dashed #f59e0b" }} />
                <span>7D Moving Avg</span>
              </span>
            )}
            {chartStyle === "dual" && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: "#3b82f6" }} />
                <span>Active Users Overlay</span>
              </span>
            )}
          </div>

          {activeHover ? (
            <div
              style={{
                padding: "0.38rem 0.8rem",
                borderRadius: "8px",
                background: adminTheme === "light" ? "#ffffff" : "#18181b",
                border: `1px solid ${metricColor}`,
                fontSize: "0.78rem",
                display: "flex",
                alignItems: "center",
                gap: "0.65rem",
                flexWrap: "wrap",
                boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
              }}
            >
              <strong style={{ color: metricColor }}>
                {activeHover.item.label} ({activeHover.item.date})
              </strong>
              <span>
                New: <strong>{activeHover.item.newUsers}</strong> (💻{activeHover.item.newDesktop} / 🌐{activeHover.item.newWeb})
              </span>
              <span>
                Active: <strong>{activeHover.item.activeUsers}</strong> (🔁{activeHover.item.returningActive})
              </span>
              <span>
                Exports: <strong>{activeHover.item.exports}</strong>
              </span>
              <span>
                Total: <strong>{activeHover.item.totalUsers}</strong>
              </span>
              {hoverDelta !== null && (
                <span style={{ color: hoverDelta >= 0 ? "#10b981" : "#ef4444", fontWeight: 700 }}>
                  ({hoverDelta >= 0 ? `+${hoverDelta}` : hoverDelta} vs prev)
                </span>
              )}
            </div>
          ) : (
            <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
              Hover over any day on the chart to inspect full breakdown
            </span>
          )}
        </div>

        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          style={{ width: "100%", height: "350px", display: "block", overflow: "visible" }}
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            <linearGradient id="growthBigAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={metricColor} stopOpacity="0.42" />
              <stop offset="100%" stopColor={metricColor} stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines & Y-Axis ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
            const y = padT + plotH * (1 - t);
            const tickVal = Math.round(minVal + span * t);
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke={adminTheme === "light" ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.08)"}
                  strokeDasharray="4 4"
                />
                <text
                  x={padL - 10}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="12"
                  fill="currentColor"
                  opacity={0.6}
                >
                  {tickVal}
                </text>
              </g>
            );
          })}

          {/* Hover Vertical Crosshair */}
          {activeHover && (
            <line
              x1={activeHover.x}
              y1={padT}
              x2={activeHover.x}
              y2={padT + plotH}
              stroke={metricColor}
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          )}

          {/* Chart Body: Bars vs Area/Line */}
          {chartStyle === "bars" ? (
            points.map((p, idx) => {
              const barW = Math.max(4, Math.min(28, (plotW / Math.max(points.length, 1)) * 0.68));
              const barH = Math.max(2, padT + plotH - p.y);
              const isHov = hoveredIdx === idx;
              return (
                <rect
                  key={p.item.date}
                  x={p.x - barW / 2}
                  y={p.y}
                  width={barW}
                  height={barH}
                  rx={Math.min(5, barW / 2)}
                  fill={metricColor}
                  fillOpacity={isHov ? 1 : 0.78}
                />
              );
            })
          ) : (
            <>
              {areaPath && <path d={areaPath} fill="url(#growthBigAreaGrad)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke={metricColor}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              {chartStyle === "dual" && dualSecondaryPath && (
                <path
                  d={dualSecondaryPath}
                  fill="none"
                  stroke="#3b82f6"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity="0.85"
                />
              )}
            </>
          )}

          {/* 7-Day Moving Average Dashed Trendline */}
          {showTrendline && metric !== "totalUsers" && trendPath && (
            <path
              d={trendPath}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2.2"
              strokeDasharray="6 4"
              strokeLinecap="round"
            />
          )}

          {/* Interactive Hover Columns, Dots & X-Axis Labels */}
          {points.map((p, idx) => {
            const showLabel = idx % labelStep === 0 || idx === points.length - 1;
            const isHov = hoveredIdx === idx;
            const colW = points.length > 1 ? plotW / (points.length - 1) : plotW;

            return (
              <g key={p.item.date}>
                {/* Invisible full-height hit zone for effortless hovering */}
                <rect
                  x={p.x - colW / 2}
                  y={padT}
                  width={Math.max(colW, 12)}
                  height={plotH + padB}
                  fill="transparent"
                  style={{ cursor: "crosshair" }}
                  onMouseEnter={() => setHoveredIdx(idx)}
                />

                {chartStyle !== "bars" && (series.length <= 35 || isHov) && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isHov ? 6.5 : 3.5}
                    fill={isHov ? "#ffffff" : metricColor}
                    stroke={metricColor}
                    strokeWidth={isHov ? 3 : 1.5}
                  />
                )}

                {isHov && (
                  <text
                    x={p.x}
                    y={Math.max(14, p.y - 11)}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="800"
                    fill={metricColor}
                  >
                    {p.val}
                  </text>
                )}

                {showLabel && (
                  <text
                    x={p.x}
                    y={svgH - 12}
                    textAnchor="middle"
                    fontSize="11.5"
                    fill="currentColor"
                    opacity={isHov ? 1 : 0.58}
                    fontWeight={isHov ? "700" : "500"}
                  >
                    {p.item.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Bottom Insights Strip: Day-of-Week Pattern + Milestone Velocity */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
          gap: "1rem",
          marginTop: "1.25rem",
        }}
      >
        {/* Day of Week Acquisition Pattern */}
        <div
          style={{
            padding: "1.05rem 1.2rem",
            borderRadius: "12px",
            background: adminTheme === "light" ? "rgba(0,0,0,0.025)" : "rgba(255,255,255,0.025)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
            <span style={{ fontSize: "0.84rem", fontWeight: "700" }}>📅 Acquisition by Day of Week (30D Avg)</span>
            <span style={{ fontSize: "0.74rem", color: "#10b981", fontWeight: "700" }}>
              Best: {bestDow.day} ({bestDow.avgNew}/day)
            </span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "0.45rem", alignItems: "end", height: "78px" }}>
            {dowStats.map((d) => {
              const pct = Math.max(12, Math.round((d.avgNew / maxDow) * 100));
              const isBest = d.day === bestDow.day && d.avgNew > 0;
              return (
                <div key={d.day} style={{ display: "flex", flexDirection: "column", alignItems: "center", height: "100%", justifyContent: "flex-end", gap: "0.25rem" }}>
                  <span style={{ fontSize: "0.66rem", fontWeight: "700", color: isBest ? "#10b981" : "var(--text-muted)" }}>
                    {d.avgNew}
                  </span>
                  <div
                    style={{
                      width: "100%",
                      height: `${pct * 0.52}px`,
                      borderRadius: "6px 6px 2px 2px",
                      background: isBest
                        ? "linear-gradient(180deg, #10b981, #059669)"
                        : "rgba(59, 130, 246, 0.45)",
                    }}
                  />
                  <span style={{ fontSize: "0.7rem", color: "var(--text-muted)", fontWeight: isBest ? "700" : "500" }}>
                    {d.day}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Growth Milestone & Velocity Summary */}
        <div
          style={{
            padding: "1.05rem 1.2rem",
            borderRadius: "12px",
            background: adminTheme === "light" ? "rgba(0,0,0,0.025)" : "rgba(255,255,255,0.025)",
            border: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: "0.65rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: "0.84rem", fontWeight: "700" }}>
              🎯 Next Milestone: {gs.nextMilestone.target.toLocaleString()} Users
            </span>
            <span style={{ fontSize: "0.78rem", fontWeight: "800", color: "#ff6600" }}>
              {gs.nextMilestone.pct}% reached
            </span>
          </div>

          <div style={{ width: "100%", height: "10px", background: "rgba(255,255,255,0.08)", borderRadius: "999px", overflow: "hidden" }}>
            <div
              style={{
                width: `${gs.nextMilestone.pct}%`,
                height: "100%",
                background: "linear-gradient(90deg, #ff6600, #f59e0b, #10b981)",
                borderRadius: "999px",
              }}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--text-muted)", flexWrap: "wrap", gap: "0.4rem" }}>
            <span>
              Current: <strong style={{ color: "var(--text-main)" }}>{totalUsers.toLocaleString()}</strong> / {gs.nextMilestone.target.toLocaleString()}
            </span>
            <span>
              Remaining: <strong style={{ color: "var(--text-main)" }}>{Math.max(0, gs.nextMilestone.target - totalUsers).toLocaleString()}</strong>
            </span>
            <span>
              ETA at 7D pace:{" "}
              <strong style={{ color: "#10b981" }}>
                {gs.nextMilestone.etaDays !== null ? `~${gs.nextMilestone.etaDays} days` : "—"}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible Exact Daily Breakdown Table */}
      {showTable && (
        <div style={{ marginTop: "1.25rem", overflowX: "auto", maxHeight: "340px", borderRadius: "10px", border: "1px solid var(--border-subtle)" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.8rem" }}>
            <thead style={{ position: "sticky", top: 0, background: adminTheme === "light" ? "#f4f4f5" : "#18181b" }}>
              <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
                <th style={{ padding: "0.6rem 0.75rem" }}>Date</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>New Users</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>💻 Desktop</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>🌐 Web</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>Active (DAU)</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>Returning</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>Exports</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>Cumulative</th>
                <th style={{ padding: "0.6rem 0.75rem" }}>7D Avg</th>
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((d) => (
                <tr key={d.date} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                  <td style={{ padding: "0.55rem 0.75rem", fontWeight: "700" }}>{d.label} ({d.date})</td>
                  <td style={{ padding: "0.55rem 0.75rem", color: "#10b981", fontWeight: "700" }}>+{d.newUsers}</td>
                  <td style={{ padding: "0.55rem 0.75rem" }}>{d.newDesktop}</td>
                  <td style={{ padding: "0.55rem 0.75rem" }}>{d.newWeb}</td>
                  <td style={{ padding: "0.55rem 0.75rem", color: "#3b82f6", fontWeight: "600" }}>{d.activeUsers}</td>
                  <td style={{ padding: "0.55rem 0.75rem", color: "#06b6d4" }}>{d.returningActive}</td>
                  <td style={{ padding: "0.55rem 0.75rem", color: "#a855f7" }}>{d.exports}</td>
                  <td style={{ padding: "0.55rem 0.75rem", fontWeight: "700" }}>{d.totalUsers.toLocaleString()}</td>
                  <td style={{ padding: "0.55rem 0.75rem", color: "#f59e0b" }}>{d.rolling7dAvg}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}


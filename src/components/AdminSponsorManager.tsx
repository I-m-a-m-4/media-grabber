"use client";

import { useState } from "react";
import {
  SponsorAdWithStats,
  AdClickEvent,
  saveSponsorAd,
  deleteSponsorAd,
  toggleSponsorAdActive,
} from "../lib/firebase";

const ACCENT_PRESETS = [
  { label: "Emerald", hex: "#10b981" },
  { label: "Crimson", hex: "#ef4444" },
  { label: "Indigo", hex: "#3b82f6" },
  { label: "Purple", hex: "#a855f7" },
  { label: "Orange", hex: "#ff6600" },
  { label: "Cyan", hex: "#06b6d4" },
  { label: "Amber", hex: "#f59e0b" },
];

function formatDurationMs(ms: number): string {
  if (!ms || ms <= 0) return "0.0s";
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function hexToRgb(hex: string) {
  const clean = (hex || "#10b981").replace("#", "").padEnd(6, "0").slice(0, 6);
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return { r: 16, g: 185, b: 129 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

export default function AdminSponsorManager({
  ads,
  recentClicks,
  adminTheme,
  onReload,
}: {
  ads: SponsorAdWithStats[];
  recentClicks: AdClickEvent[];
  adminTheme: "dark" | "light";
  onReload: () => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [url, setUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [emoji, setEmoji] = useState("🚀");
  const [accentColor, setAccentColor] = useState("#10b981");
  const [side, setSide] = useState<"left" | "right">("left");
  const [order, setOrder] = useState<number>(1);
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const activeAds = ads.filter((a) => a.active);
  const totalImpressions = ads.reduce((s, a) => s + (a.stats.impressions || 0), 0);
  const totalClicks = ads.reduce((s, a) => s + (a.stats.clicks || 0), 0);
  const totalHovers = ads.reduce((s, a) => s + (a.stats.hoverCount || 0), 0);
  const totalHoverMs = ads.reduce((s, a) => s + (a.stats.totalHoverMs || 0), 0);
  const totalViewMs = ads.reduce((s, a) => s + (a.stats.totalViewMs || 0), 0);
  const overallCtr = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;
  const avgHoverMs = totalHovers > 0 ? totalHoverMs / totalHovers : 0;

  function resetForm() {
    setEditingId(null);
    setName("");
    setTagline("");
    setUrl("");
    setLogoUrl("");
    setEmoji("🚀");
    setAccentColor("#10b981");
    setSide("left");
    setOrder(ads.length + 1);
    setActive(true);
  }

  function startEdit(ad: SponsorAdWithStats) {
    setEditingId(ad.id);
    setName(ad.name);
    setTagline(ad.tagline);
    setUrl(ad.url);
    setLogoUrl(ad.logoUrl || "");
    setEmoji(ad.emoji || "");
    setAccentColor(ad.accentColor || "#10b981");
    setSide(ad.side);
    setOrder(ad.order || 1);
    setActive(ad.active);
    setStatusMsg(`Editing "${ad.name}"`);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !tagline.trim() || !url.trim()) return;
    setSaving(true);
    setStatusMsg("");
    try {
      await saveSponsorAd({
        id: editingId || undefined,
        name,
        tagline,
        url: /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`,
        logoUrl,
        emoji,
        accentColor,
        side,
        order,
        active,
      });
      setStatusMsg(editingId ? `Updated "${name}"!` : `Published "${name}" to ${side} rail!`);
      resetForm();
      await onReload();
    } catch (err: any) {
      setStatusMsg(`Error: ${err?.message || err}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(ad: SponsorAdWithStats) {
    if (!confirm(`Delete sponsor card "${ad.name}"?`)) return;
    await deleteSponsorAd(ad.id);
    if (editingId === ad.id) resetForm();
    await onReload();
  }

  async function handleToggle(ad: SponsorAdWithStats) {
    await toggleSponsorAdActive(ad.id, !ad.active);
    await onReload();
  }

  const previewRgb = hexToRgb(accentColor);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.75rem", marginBottom: "2rem" }}>
      {/* KPI Summary Row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "1rem" }}>
        <div className="card" style={{ padding: "1.25rem", border: "1px solid rgba(16, 185, 129, 0.28)" }}>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>Live Promo Cards</div>
          <div style={{ fontSize: "2rem", fontWeight: "800", color: "#10b981", marginTop: "0.25rem" }}>
            {activeAds.length} <span style={{ fontSize: "0.95rem", color: "var(--text-muted)" }}>/ 10 spots</span>
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginTop: "0.25rem" }}>
            Left: {activeAds.filter((a) => a.side === "left").length} • Right: {activeAds.filter((a) => a.side === "right").length}
          </div>
        </div>

        <div className="card" style={{ padding: "1.25rem", border: "1px solid rgba(59, 130, 246, 0.28)" }}>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>Total Impressions</div>
          <div style={{ fontSize: "2rem", fontWeight: "800", color: "#3b82f6", marginTop: "0.25rem" }}>
            {totalImpressions.toLocaleString()}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginTop: "0.25rem" }}>
            Hovers: <strong>{totalHovers.toLocaleString()}</strong>
          </div>
        </div>

        <div className="card" style={{ padding: "1.25rem", border: "1px solid rgba(255, 102, 0, 0.28)" }}>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>Total Clicks &amp; CTR</div>
          <div style={{ fontSize: "2rem", fontWeight: "800", color: "#ff6600", marginTop: "0.25rem" }}>
            {totalClicks.toLocaleString()}{" "}
            <span style={{ fontSize: "0.95rem", color: "#10b981" }}>({overallCtr.toFixed(2)}%)</span>
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginTop: "0.25rem" }}>
            Click-through rate across all cards
          </div>
        </div>

        <div className="card" style={{ padding: "1.25rem", border: "1px solid rgba(168, 85, 247, 0.28)" }}>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: "700" }}>Attention / Dwell Time</div>
          <div style={{ fontSize: "2rem", fontWeight: "800", color: "#a855f7", marginTop: "0.25rem" }}>
            {formatDurationMs(avgHoverMs)}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginTop: "0.25rem" }}>
            Avg hover • Total view: <strong>{formatDurationMs(totalViewMs)}</strong>
          </div>
        </div>
      </div>

      {/* Create / Edit Sponsor Card + Live Preview */}
      <div className="card" style={{ padding: "1.75rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.25rem", flexWrap: "wrap", gap: "0.5rem" }}>
          <div>
            <h3 style={{ fontSize: "1.2rem", fontWeight: "700" }}>
              {editingId ? "✏️ Edit Promo / Sponsor Card" : "➕ Add App Promo / Sponsor Card"}
            </h3>
            <p style={{ fontSize: "0.825rem", color: "var(--text-muted)", marginTop: "0.2rem" }}>
              Cards appear instantly in the left &amp; right sidebars of Media Grabber (TrustMRR-style) with automatic click, hover, and dwell-time analytics.
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              style={{
                padding: "0.4rem 0.85rem",
                borderRadius: "8px",
                background: "rgba(255,255,255,0.08)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-main)",
                cursor: "pointer",
                fontSize: "0.8rem",
                fontWeight: "600",
              }}
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 240px", gap: "1.5rem", alignItems: "start" }}>
          <form onSubmit={handleSave} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "1rem" }}>
            <div>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.35rem", color: "var(--text-muted)" }}>
                App / Brand Name *
              </label>
              <input
                type="text"
                className="url-input"
                placeholder="e.g. Zeneva POS"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.35rem", color: "var(--text-muted)" }}>
                Destination URL *
              </label>
              <input
                type="url"
                className="url-input"
                placeholder="https://your-app.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
            </div>

            <div style={{ gridColumn: "1 / -1" }}>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.35rem", color: "var(--text-muted)" }}>
                Short Tagline (1–2 lines) *
              </label>
              <input
                type="text"
                className="url-input"
                placeholder="e.g. All-in-one inventory, sales & invoicing for modern retail stores"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                maxLength={110}
                required
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.35rem", color: "var(--text-muted)" }}>
                Logo Image URL (Optional)
              </label>
              <input
                type="url"
                className="url-input"
                placeholder="https://.../icon.png"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.35rem", color: "var(--text-muted)" }}>
                Fallback Emoji (if no logo URL)
              </label>
              <input
                type="text"
                className="url-input"
                placeholder="🚀"
                value={emoji}
                onChange={(e) => setEmoji(e.target.value)}
                maxLength={4}
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.35rem", color: "var(--text-muted)" }}>
                Sidebar Position
              </label>
              <select
                value={side}
                onChange={(e) => setSide(e.target.value as "left" | "right")}
                className="url-input"
              >
                <option value="left">Left Sidebar Rail</option>
                <option value="right">Right Sidebar Rail</option>
              </select>
            </div>

            <div>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.35rem", color: "var(--text-muted)" }}>
                Sort Order (1 = Top)
              </label>
              <input
                type="number"
                min={1}
                max={20}
                className="url-input"
                value={order}
                onChange={(e) => setOrder(Number(e.target.value) || 1)}
              />
            </div>

            <div style={{ gridColumn: "1 / -1" }}>
              <label style={{ display: "block", fontSize: "0.78rem", fontWeight: "600", marginBottom: "0.4rem", color: "var(--text-muted)" }}>
                Card Accent Tint
              </label>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                {ACCENT_PRESETS.map((p) => (
                  <button
                    key={p.hex}
                    type="button"
                    onClick={() => setAccentColor(p.hex)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.35rem",
                      padding: "0.35rem 0.65rem",
                      borderRadius: "8px",
                      fontSize: "0.75rem",
                      fontWeight: "600",
                      cursor: "pointer",
                      background: accentColor === p.hex ? `${p.hex}33` : "rgba(255,255,255,0.04)",
                      border: accentColor === p.hex ? `1.5px solid ${p.hex}` : "1px solid var(--border-subtle)",
                      color: "var(--text-main)",
                    }}
                  >
                    <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: p.hex }} />
                    {p.label}
                  </button>
                ))}
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  title="Custom Hex Color"
                  style={{ width: "34px", height: "30px", border: "none", background: "transparent", cursor: "pointer" }}
                />
              </div>
            </div>

            <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "1rem", marginTop: "0.25rem" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontSize: "0.85rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                <span>Live immediately on homepage</span>
              </label>

              <button type="submit" className="primary-btn" disabled={saving} style={{ padding: "0.65rem 1.4rem" }}>
                {saving ? "Saving..." : editingId ? "Update Promo Card" : "Publish Promo Card"}
              </button>
            </div>

            {statusMsg && (
              <div style={{ gridColumn: "1 / -1", fontSize: "0.82rem", color: statusMsg.startsWith("Error") ? "#ef4444" : "#10b981", fontWeight: "600" }}>
                {statusMsg}
              </div>
            )}
          </form>

          {/* Live TrustMRR-style Card Preview */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.6rem" }}>
            <div style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-muted)", fontWeight: "700" }}>
              Live Sidebar Preview ({side})
            </div>
            <div
              style={{
                width: "215px",
                padding: "1.05rem 0.95rem",
                borderRadius: "14px",
                textAlign: "center",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                background: `rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, ${adminTheme === "light" ? 0.1 : 0.17})`,
                border: `1px solid rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, 0.38)`,
              }}
            >
              <div
                style={{
                  width: "34px",
                  height: "34px",
                  borderRadius: "9px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: "0.55rem",
                  overflow: "hidden",
                  background: `rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, 0.28)`,
                  border: `1px solid rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, 0.45)`,
                }}
              >
                {logoUrl ? (
                  <img src={logoUrl} alt="Preview" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                ) : (
                  <span style={{ fontSize: "1.05rem" }}>{emoji || (name ? name[0].toUpperCase() : "A")}</span>
                )}
              </div>
              <div style={{ fontSize: "0.88rem", fontWeight: "700", marginBottom: "0.25rem" }}>
                {name || "Your App Name"}
              </div>
              <div style={{ fontSize: "0.73rem", color: "var(--text-muted)", lineHeight: 1.38 }}>
                {tagline || "Short punchy tagline explaining what your app does."}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Managed Ads Performance Table */}
      <div className="card" style={{ padding: "1.75rem" }}>
        <h3 style={{ fontSize: "1.15rem", fontWeight: "700", marginBottom: "0.3rem" }}>
          📊 Active &amp; Paused Promo Cards ({ads.length})
        </h3>
        <p style={{ fontSize: "0.82rem", color: "var(--text-muted)", marginBottom: "1.25rem" }}>
          Real-time impressions, clicks, CTR, hover intent, and visible dwell time per card.
        </p>

        {ads.length === 0 ? (
          <div style={{ textAlign: "center", padding: "2rem 1rem", color: "var(--text-muted)", fontSize: "0.9rem" }}>
            No promo cards created yet. Add your first app above and it will appear in the homepage sidebars immediately!
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.85rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
                  <th style={{ padding: "0.7rem 0.8rem" }}>Card</th>
                  <th style={{ padding: "0.7rem 0.8rem" }}>Rail</th>
                  <th style={{ padding: "0.7rem 0.8rem" }}>Status</th>
                  <th style={{ padding: "0.7rem 0.8rem" }}>Impressions</th>
                  <th style={{ padding: "0.7rem 0.8rem" }}>Clicks</th>
                  <th style={{ padding: "0.7rem 0.8rem" }}>CTR</th>
                  <th style={{ padding: "0.7rem 0.8rem" }}>Hovers / Avg Hover</th>
                  <th style={{ padding: "0.7rem 0.8rem" }}>Total View Time</th>
                  <th style={{ padding: "0.7rem 0.8rem", textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {ads.map((ad) => {
                  const ctr = ad.stats.impressions > 0 ? (ad.stats.clicks / ad.stats.impressions) * 100 : 0;
                  const avgH = ad.stats.hoverCount > 0 ? ad.stats.totalHoverMs / ad.stats.hoverCount : 0;
                  return (
                    <tr key={ad.id} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                      <td style={{ padding: "0.8rem" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                          <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: ad.accentColor, flexShrink: 0 }} />
                          <div>
                            <div style={{ fontWeight: "700" }}>{ad.name}</div>
                            <div style={{ fontSize: "0.73rem", color: "var(--text-muted)", maxWidth: "220px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {ad.tagline}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: "0.8rem", textTransform: "capitalize" }}>
                        {ad.side} #{ad.order}
                      </td>
                      <td style={{ padding: "0.8rem" }}>
                        <button
                          type="button"
                          onClick={() => handleToggle(ad)}
                          style={{
                            padding: "0.22rem 0.6rem",
                            borderRadius: "10px",
                            border: "none",
                            cursor: "pointer",
                            fontSize: "0.74rem",
                            fontWeight: "700",
                            background: ad.active ? "rgba(16, 185, 129, 0.2)" : "rgba(255,255,255,0.08)",
                            color: ad.active ? "#10b981" : "var(--text-muted)",
                          }}
                        >
                          {ad.active ? "● Live" : "Paused"}
                        </button>
                      </td>
                      <td style={{ padding: "0.8rem", fontWeight: "600" }}>{ad.stats.impressions.toLocaleString()}</td>
                      <td style={{ padding: "0.8rem", fontWeight: "700", color: "#ff6600" }}>{ad.stats.clicks.toLocaleString()}</td>
                      <td style={{ padding: "0.8rem", fontWeight: "600", color: ctr >= 2 ? "#10b981" : "var(--text-main)" }}>
                        {ctr.toFixed(2)}%
                      </td>
                      <td style={{ padding: "0.8rem", fontSize: "0.8rem" }}>
                        {ad.stats.hoverCount} <span style={{ color: "var(--text-muted)" }}>({formatDurationMs(avgH)})</span>
                      </td>
                      <td style={{ padding: "0.8rem", fontSize: "0.8rem", color: "#a855f7", fontWeight: "600" }}>
                        {formatDurationMs(ad.stats.totalViewMs)}
                      </td>
                      <td style={{ padding: "0.8rem", textAlign: "right", whiteSpace: "nowrap" }}>
                        <button
                          type="button"
                          onClick={() => startEdit(ad)}
                          style={{
                            padding: "0.28rem 0.6rem",
                            borderRadius: "6px",
                            background: "rgba(59, 130, 246, 0.16)",
                            color: "#3b82f6",
                            border: "none",
                            cursor: "pointer",
                            fontSize: "0.75rem",
                            fontWeight: "600",
                            marginRight: "0.4rem",
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(ad)}
                          style={{
                            padding: "0.28rem 0.6rem",
                            borderRadius: "6px",
                            background: "rgba(239, 68, 68, 0.16)",
                            color: "#ef4444",
                            border: "none",
                            cursor: "pointer",
                            fontSize: "0.75rem",
                            fontWeight: "600",
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Ad Clicks Feed */}
      <div className="card" style={{ padding: "1.75rem" }}>
        <h3 style={{ fontSize: "1.1rem", fontWeight: "700", marginBottom: "0.3rem" }}>
          🖱️ Recent Ad Clicks ({recentClicks.length})
        </h3>
        <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "1rem" }}>
          Tracks every click with how long the user hovered and viewed the card before clicking.
        </p>

        {recentClicks.length === 0 ? (
          <div style={{ textAlign: "center", padding: "1.5rem", color: "var(--text-muted)", fontSize: "0.85rem" }}>
            No ad clicks logged yet.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.83rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
                  <th style={{ padding: "0.65rem 0.8rem" }}>Promo Card</th>
                  <th style={{ padding: "0.65rem 0.8rem" }}>Rail</th>
                  <th style={{ padding: "0.65rem 0.8rem" }}>Platform</th>
                  <th style={{ padding: "0.65rem 0.8rem" }}>Country</th>
                  <th style={{ padding: "0.65rem 0.8rem" }}>Hover Before Click</th>
                  <th style={{ padding: "0.65rem 0.8rem" }}>View Time</th>
                  <th style={{ padding: "0.65rem 0.8rem" }}>Time</th>
                </tr>
              </thead>
              <tbody>
                {recentClicks.slice(0, 40).map((clk) => (
                  <tr key={clk.id} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                    <td style={{ padding: "0.7rem 0.8rem", fontWeight: "700", color: "#ff6600" }}>{clk.adName}</td>
                    <td style={{ padding: "0.7rem 0.8rem", textTransform: "capitalize" }}>{clk.side}</td>
                    <td style={{ padding: "0.7rem 0.8rem" }}>{clk.platform}</td>
                    <td style={{ padding: "0.7rem 0.8rem" }}>{clk.country || "—"}</td>
                    <td style={{ padding: "0.7rem 0.8rem" }}>{formatDurationMs(clk.hoverMs)}</td>
                    <td style={{ padding: "0.7rem 0.8rem" }}>{formatDurationMs(clk.viewMs)}</td>
                    <td style={{ padding: "0.7rem 0.8rem", color: "var(--text-muted)" }}>
                      {new Date(clk.ts).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}


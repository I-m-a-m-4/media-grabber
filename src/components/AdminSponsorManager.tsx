"use client";

import { useRef, useState } from "react";
import {
  SponsorAdAnimation,
  SponsorAdWithStats,
  AdClickEvent,
  saveSponsorAd,
  deleteSponsorAd,
  toggleSponsorAdActive,
  reorderSponsorAds,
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

const ANIMATION_PRESETS: Array<{
  id: SponsorAdAnimation;
  label: string;
  desc: string;
}> = [
  { id: "none", label: "Static", desc: "Clean hover lift only" },
  { id: "shimmer", label: "✨ Shimmer", desc: "Diagonal light sweep" },
  { id: "glow-pulse", label: "💫 Glow Pulse", desc: "Breathing accent halo" },
  { id: "float", label: "🎈 Float", desc: "Gentle vertical levitation" },
  { id: "attention-pop", label: "🔥 Attention Pop", desc: "Periodic micro-nudge" },
  { id: "tilt-shine", label: "⚡ 3D Tilt Shine", desc: "Subtle 3D tilt + gleam" },
];

const BADGE_PRESETS = ["", "NEW", "FREE", "HOT", "PRO", "TRY IT"];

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

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });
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
  const [badge, setBadge] = useState("");
  const [animation, setAnimation] = useState<SponsorAdAnimation>("shimmer");
  const [accentColor, setAccentColor] = useState("#10b981");
  const [side, setSide] = useState<"left" | "right">("left");
  const [order, setOrder] = useState<number>(1);
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  // ImgBB Upload state
  const [uploadingImg, setUploadingImg] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [imgDragOver, setImgDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);

  // Interactive Canvas Drag-and-Drop state
  const [draggingAdId, setDraggingAdId] = useState<string | null>(null);
  const [dropTargetRail, setDropTargetRail] = useState<"left" | "right" | null>(null);
  const [dropTargetSlot, setDropTargetSlot] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const activeAds = ads.filter((a) => a.active);
  const leftAds = ads
    .filter((a) => a.side === "left")
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  const rightAds = ads
    .filter((a) => a.side === "right")
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  const totalImpressions = ads.reduce((s, a) => s + (a.stats.impressions || 0), 0);
  const totalClicks = ads.reduce((s, a) => s + (a.stats.clicks || 0), 0);
  const totalHovers = ads.reduce((s, a) => s + (a.stats.hoverCount || 0), 0);
  const totalHoverMs = ads.reduce((s, a) => s + (a.stats.totalHoverMs || 0), 0);
  const totalViewMs = ads.reduce((s, a) => s + (a.stats.totalViewMs || 0), 0);
  const overallCtr = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;
  const avgHoverMs = totalHovers > 0 ? totalHoverMs / totalHovers : 0;

  // Rail CTR comparison
  const leftImps = leftAds.reduce((s, a) => s + (a.stats.impressions || 0), 0);
  const leftClicks = leftAds.reduce((s, a) => s + (a.stats.clicks || 0), 0);
  const leftCtr = leftImps > 0 ? (leftClicks / leftImps) * 100 : 0;
  const rightImps = rightAds.reduce((s, a) => s + (a.stats.impressions || 0), 0);
  const rightClicks = rightAds.reduce((s, a) => s + (a.stats.clicks || 0), 0);
  const rightCtr = rightImps > 0 ? (rightClicks / rightImps) * 100 : 0;

  // Best converting ad ID
  const topConverterId = (() => {
    let bestId: string | null = null;
    let bestCtr = 0;
    for (const ad of ads) {
      if (ad.stats.clicks > 0 && ad.stats.impressions > 0) {
        const ctr = ad.stats.clicks / ad.stats.impressions;
        if (ctr > bestCtr) {
          bestCtr = ctr;
          bestId = ad.id;
        }
      }
    }
    return bestId;
  })();

  function resetForm(presetSide?: "left" | "right", presetOrder?: number) {
    setEditingId(null);
    setName("");
    setTagline("");
    setUrl("");
    setLogoUrl("");
    setEmoji("🚀");
    setBadge("");
    setAnimation("shimmer");
    setAccentColor("#10b981");
    setSide(presetSide || "left");
    setOrder(presetOrder || ads.length + 1);
    setActive(true);
    setUploadError("");
  }

  function startEdit(ad: SponsorAdWithStats) {
    setEditingId(ad.id);
    setName(ad.name);
    setTagline(ad.tagline);
    setUrl(ad.url);
    setLogoUrl(ad.logoUrl || "");
    setEmoji(ad.emoji || "");
    setBadge(ad.badge || "");
    setAnimation(ad.animation || "none");
    setAccentColor(ad.accentColor || "#10b981");
    setSide(ad.side);
    setOrder(ad.order || 1);
    setActive(ad.active);
    setUploadError("");
    setStatusMsg(`Editing "${ad.name}"`);
    editorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function startNewAtSlot(targetSide: "left" | "right", slotIndex: number) {
    resetForm(targetSide, slotIndex);
    setStatusMsg(`Creating new promo card at ${targetSide.toUpperCase()} Rail • Slot #${slotIndex}`);
    editorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function handleImageFileUpload(file: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setUploadError("Please select an image file (PNG, JPG, WebP, GIF, or SVG).");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadError("Image must be under 10 MB.");
      return;
    }

    const apiKey = process.env.NEXT_PUBLIC_IMGBB_API_KEY;
    if (!apiKey) {
      setUploadError("Missing NEXT_PUBLIC_IMGBB_API_KEY in environment.");
      return;
    }

    setUploadingImg(true);
    setUploadError("");
    try {
      const base64 = await fileToBase64(file);
      const formData = new FormData();
      formData.append("image", base64);
      formData.append("name", (name || file.name.replace(/\.[^.]+$/, "")).slice(0, 48));

      const res = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message || `ImgBB upload failed (${res.status})`);
      }
      const hostedUrl = json.data?.display_url || json.data?.url || "";
      if (!hostedUrl) throw new Error("ImgBB did not return an image URL.");
      setLogoUrl(hostedUrl);
      setStatusMsg("✅ Image uploaded to ImgBB!");
    } catch (err: any) {
      setUploadError(err?.message || "Failed to upload image to ImgBB.");
    } finally {
      setUploadingImg(false);
    }
  }

  async function handleCanvasDrop(
    dragId: string,
    targetSide: "left" | "right",
    targetIndex: number
  ) {
    const draggedAd = ads.find((a) => a.id === dragId);
    if (!draggedAd) return;

    const nextLeft = leftAds.filter((a) => a.id !== dragId);
    const nextRight = rightAds.filter((a) => a.id !== dragId);

    const destList = targetSide === "left" ? nextLeft : nextRight;
    const clampedIdx = Math.max(0, Math.min(destList.length, targetIndex));
    destList.splice(clampedIdx, 0, { ...draggedAd, side: targetSide });

    const updates: Array<{ id: string; side: "left" | "right"; order: number }> = [
      ...nextLeft.map((a, idx) => ({ id: a.id, side: "left" as const, order: idx + 1 })),
      ...nextRight.map((a, idx) => ({ id: a.id, side: "right" as const, order: idx + 1 })),
    ];

    setReordering(true);
    setStatusMsg(`Moving "${draggedAd.name}" to ${targetSide.toUpperCase()} Rail #${clampedIdx + 1}...`);
    try {
      await reorderSponsorAds(updates);
      await onReload();
      setStatusMsg(`✅ Saved "${draggedAd.name}" at ${targetSide.toUpperCase()} Rail #${clampedIdx + 1}`);
    } catch (err: any) {
      setStatusMsg(`Error reordering: ${err?.message || err}`);
    } finally {
      setReordering(false);
      setDraggingAdId(null);
      setDropTargetRail(null);
      setDropTargetSlot(null);
    }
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
        badge,
        animation,
        accentColor,
        side,
        order,
        active,
      });
      setStatusMsg(editingId ? `✅ Updated "${name}"!` : `✅ Published "${name}" to ${side} rail!`);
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
  const previewAnimClass = animation && animation !== "none" ? `sponsor-anim-${animation}` : "";

  function renderCanvasRail(railSide: "left" | "right", list: SponsorAdWithStats[]) {
    const slots = [0, 1, 2, 3, 4];
    const isRailOver = dropTargetRail === railSide;

    return (
      <div
        className={`admin-canvas-rail ${isRailOver ? "is-drop-target" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDropTargetRail(railSide);
        }}
        onDragLeave={() => {
          if (dropTargetRail === railSide) setDropTargetRail(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const dragId = e.dataTransfer.getData("text/plain") || draggingAdId;
          if (dragId) {
            handleCanvasDrop(dragId, railSide, list.length);
          }
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: "0.7rem",
            fontWeight: "700",
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            color: "var(--text-muted)",
            marginBottom: "0.2rem",
          }}
        >
          <span>{railSide === "left" ? "⬅️ Left Rail" : "Right Rail ➡️"}</span>
          <span>{list.length}/5</span>
        </div>

        {slots.map((slotIdx) => {
          const ad = list[slotIdx];
          const slotKey = `${railSide}_${slotIdx}`;
          const isSlotOver = dropTargetSlot === slotKey;

          if (!ad) {
            return (
              <div
                key={slotKey}
                className={`admin-canvas-slot-empty ${isSlotOver ? "is-over" : ""}`}
                onClick={() => startNewAtSlot(railSide, slotIdx + 1)}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropTargetRail(railSide);
                  setDropTargetSlot(slotKey);
                }}
                onDragLeave={() => {
                  if (dropTargetSlot === slotKey) setDropTargetSlot(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const dragId = e.dataTransfer.getData("text/plain") || draggingAdId;
                  if (dragId) handleCanvasDrop(dragId, railSide, slotIdx);
                }}
              >
                + Slot {slotIdx + 1} (Drop or Click)
              </div>
            );
          }

          const { r, g, b } = hexToRgb(ad.accentColor);
          const animCls = ad.animation && ad.animation !== "none" ? `sponsor-anim-${ad.animation}` : "";
          const ctr = ad.stats.impressions > 0 ? (ad.stats.clicks / ad.stats.impressions) * 100 : 0;

          return (
            <div
              key={ad.id}
              draggable
              onDragStart={(e) => {
                setDraggingAdId(ad.id);
                e.dataTransfer.setData("text/plain", ad.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                setDraggingAdId(null);
                setDropTargetRail(null);
                setDropTargetSlot(null);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDropTargetRail(railSide);
                setDropTargetSlot(slotKey);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const dragId = e.dataTransfer.getData("text/plain") || draggingAdId;
                if (dragId && dragId !== ad.id) {
                  handleCanvasDrop(dragId, railSide, slotIdx);
                }
              }}
              onClick={() => startEdit(ad)}
              className={`sponsor-rail-card admin-canvas-card ${animCls} ${
                draggingAdId === ad.id ? "is-dragging" : ""
              } ${editingId === ad.id ? "is-selected" : ""}`}
              style={
                {
                  "--ad-rgb": `${r}, ${g}, ${b}`,
                  padding: "0.65rem 0.6rem",
                  background: `rgba(${r}, ${g}, ${b}, ${adminTheme === "light" ? 0.1 : 0.18})`,
                  border: isSlotOver
                    ? "2px dashed #ff6600"
                    : `1px solid rgba(${r}, ${g}, ${b}, 0.4)`,
                  opacity: ad.active ? 1 : 0.52,
                } as React.CSSProperties
              }
              title="Drag to reposition or click to edit"
            >
              {ad.badge && (
                <span className="sponsor-rail-badge" style={{ top: "4px", right: "5px", fontSize: "0.55rem" }}>
                  {ad.badge}
                </span>
              )}
              <div
                className="sponsor-rail-icon"
                style={{
                  width: "26px",
                  height: "26px",
                  marginBottom: "0.35rem",
                  background: `rgba(${r}, ${g}, ${b}, 0.28)`,
                  border: `1px solid rgba(${r}, ${g}, ${b}, 0.45)`,
                }}
              >
                {ad.logoUrl ? (
                  <img src={ad.logoUrl} alt="" className="sponsor-rail-logo-img" />
                ) : (
                  <span style={{ fontSize: "0.85rem" }}>{ad.emoji || ad.name.slice(0, 1).toUpperCase()}</span>
                )}
              </div>
              <div style={{ fontSize: "0.76rem", fontWeight: 700, lineHeight: 1.2 }}>
                {ad.name}
              </div>
              <div
                style={{
                  fontSize: "0.64rem",
                  color: "var(--text-muted)",
                  marginTop: "0.15rem",
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                }}
              >
                {ad.tagline}
              </div>

              {/* Quick canvas footer: CTR + quick move buttons */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  width: "100%",
                  marginTop: "0.45rem",
                  paddingTop: "0.35rem",
                  borderTop: "1px solid rgba(255,255,255,0.08)",
                  fontSize: "0.62rem",
                  color: "var(--text-muted)",
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <span>
                  {ad.active ? "🟢" : "⏸️"} {ctr.toFixed(1)}%
                </span>
                <div style={{ display: "flex", gap: "0.2rem" }}>
                  {slotIdx > 0 && (
                    <button
                      type="button"
                      title="Move Up"
                      onClick={() => handleCanvasDrop(ad.id, railSide, slotIdx - 1)}
                      style={{
                        padding: "0.1rem 0.28rem",
                        fontSize: "0.62rem",
                        background: "rgba(255,255,255,0.08)",
                        border: "none",
                        borderRadius: "4px",
                        color: "var(--text-main)",
                        cursor: "pointer",
                      }}
                    >
                      ↑
                    </button>
                  )}
                  <button
                    type="button"
                    title={railSide === "left" ? "Move to Right Rail" : "Move to Left Rail"}
                    onClick={() =>
                      handleCanvasDrop(ad.id, railSide === "left" ? "right" : "left", 0)
                    }
                    style={{
                      padding: "0.1rem 0.28rem",
                      fontSize: "0.62rem",
                      background: "rgba(255,255,255,0.08)",
                      border: "none",
                      borderRadius: "4px",
                      color: "var(--text-main)",
                      cursor: "pointer",
                    }}
                  >
                    {railSide === "left" ? "→" : "←"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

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
            Left CTR: <strong>{leftCtr.toFixed(1)}%</strong> • Right CTR: <strong>{rightCtr.toFixed(1)}%</strong>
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

      {/* Interactive Live Placement Canvas */}
      <div className="card" style={{ padding: "1.5rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "1rem" }}>
          <div>
            <h2 style={{ fontSize: "1.1rem", margin: 0 }}>
              🎨 Interactive Live Placement Canvas
            </h2>
            <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", margin: "0.2rem 0 0 0" }}>
              Drag any card between Left &amp; Right rails or reorder slots in real time. Click any card to edit, or click an empty slot to add one there.
            </p>
          </div>
          {reordering && (
            <span style={{ fontSize: "0.78rem", color: "#ff6600", fontWeight: 700 }}>
              Saving new layout...
            </span>
          )}
        </div>

        <div className="admin-canvas-stage">
          {renderCanvasRail("left", leftAds)}

          {/* Center Media Grabber Mockup Preview */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "1.25rem 1rem",
              borderRadius: "14px",
              border: "1px solid var(--border-subtle)",
              background: "rgba(255, 255, 255, 0.02)",
              minHeight: "360px",
              gap: "1rem",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: "100%",
                maxWidth: "380px",
                padding: "0.55rem 0.85rem",
                borderRadius: "10px",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "0.75rem",
                fontWeight: 700,
              }}
            >
              <span>🟠 Universal Media Grabber</span>
              <span
                style={{
                  padding: "0.2rem 0.55rem",
                  borderRadius: "999px",
                  background: "#ff6600",
                  color: "#fff",
                  fontSize: "0.66rem",
                }}
              >
                🧡 Support Us
              </span>
            </div>

            <div>
              <div style={{ fontSize: "1.15rem", fontWeight: 800 }}>
                Universal Link &amp; <span style={{ color: "#ff6600" }}>Media Downloader</span>
              </div>
              <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.25rem" }}>
                Your promo cards flank this main workspace on desktop screens
              </div>
            </div>

            <div
              style={{
                width: "100%",
                maxWidth: "380px",
                padding: "0.7rem 0.85rem",
                borderRadius: "10px",
                border: "1px solid var(--border-subtle)",
                background: "rgba(0,0,0,0.22)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "0.72rem",
                color: "var(--text-muted)",
              }}
            >
              <span>Paste link here (YouTube, Instagram, TikTok...)</span>
              <span
                style={{
                  padding: "0.3rem 0.65rem",
                  borderRadius: "7px",
                  background: "#ff6600",
                  color: "#fff",
                  fontWeight: 700,
                  fontSize: "0.68rem",
                }}
              >
                Fetch Assets
              </span>
            </div>

            {/* Rail Performance Mini-Comparison */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "0.6rem",
                width: "100%",
                maxWidth: "380px",
                marginTop: "0.5rem",
              }}
            >
              <div
                style={{
                  padding: "0.6rem",
                  borderRadius: "10px",
                  background: "rgba(59, 130, 246, 0.08)",
                  border: "1px solid rgba(59, 130, 246, 0.22)",
                }}
              >
                <div style={{ fontSize: "0.66rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                  Left Rail Performance
                </div>
                <div style={{ fontSize: "0.95rem", fontWeight: 800, marginTop: "0.2rem" }}>
                  {leftClicks} clicks • <span style={{ color: "#10b981" }}>{leftCtr.toFixed(1)}% CTR</span>
                </div>
              </div>
              <div
                style={{
                  padding: "0.6rem",
                  borderRadius: "10px",
                  background: "rgba(168, 85, 247, 0.08)",
                  border: "1px solid rgba(168, 85, 247, 0.22)",
                }}
              >
                <div style={{ fontSize: "0.66rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
                  Right Rail Performance
                </div>
                <div style={{ fontSize: "0.95rem", fontWeight: 800, marginTop: "0.2rem" }}>
                  {rightClicks} clicks • <span style={{ color: "#10b981" }}>{rightCtr.toFixed(1)}% CTR</span>
                </div>
              </div>
            </div>
          </div>

          {renderCanvasRail("right", rightAds)}
        </div>
      </div>

      {/* Create / Edit Promo Card + Live Preview */}
      <div
        ref={editorRef}
        className="card"
        style={{ padding: "1.5rem", display: "grid", gridTemplateColumns: "minmax(0, 1.55fr) minmax(240px, 0.85fr)", gap: "1.5rem" }}
      >
        <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: "0.95rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <h2 style={{ fontSize: "1.1rem", margin: 0 }}>
              {editingId ? "✏️ Edit Promo Card" : "➕ Add New App Promo / Sponsor Card"}
            </h2>
            {editingId && (
              <button
                type="button"
                className="secondary-btn"
                onClick={() => resetForm()}
                style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                App / Sponsor Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g. NetSentry"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="url-input"
                style={{ width: "100%", padding: "0.6rem 0.8rem", fontSize: "0.88rem" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                Destination URL *
              </label>
              <input
                type="text"
                required
                placeholder="https://yourapp.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="url-input"
                style={{ width: "100%", padding: "0.6rem 0.8rem", fontSize: "0.88rem" }}
              />
            </div>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
              Short Tagline (1–2 lines) *
            </label>
            <input
              type="text"
              required
              maxLength={90}
              placeholder="e.g. Real-time Windows network firewall & live traffic monitor"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="url-input"
              style={{ width: "100%", padding: "0.6rem 0.8rem", fontSize: "0.88rem" }}
            />
          </div>

          {/* Direct ImgBB Image Uploader */}
          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.35rem" }}>
              App Icon / Logo (Upload directly via ImgBB — no URL pasting needed)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageFileUpload(file);
                e.target.value = "";
              }}
            />

            <div
              className={`imgbb-dropzone ${imgDragOver ? "is-dragover" : ""}`}
              onClick={() => !uploadingImg && fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setImgDragOver(true);
              }}
              onDragLeave={() => setImgDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setImgDragOver(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleImageFileUpload(file);
              }}
            >
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Uploaded logo"
                  style={{
                    width: "44px",
                    height: "44px",
                    borderRadius: "10px",
                    objectFit: "cover",
                    border: "1px solid var(--border-subtle)",
                    flexShrink: 0,
                  }}
                />
              ) : (
                <div
                  style={{
                    width: "44px",
                    height: "44px",
                    borderRadius: "10px",
                    background: "rgba(255, 102, 0, 0.12)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "1.25rem",
                    flexShrink: 0,
                  }}
                >
                  {uploadingImg ? "⏳" : "🖼️"}
                </div>
              )}

              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "0.82rem", fontWeight: 700 }}>
                  {uploadingImg
                    ? "Uploading to ImgBB..."
                    : logoUrl
                    ? "Logo uploaded! Click or drop to replace"
                    : "Click to upload image or drag & drop here"}
                </div>
                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.15rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {logoUrl ? logoUrl : "PNG, JPG, WebP, GIF, SVG • Auto-hosted via ImgBB"}
                </div>
              </div>

              {logoUrl && (
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLogoUrl("");
                  }}
                  style={{ padding: "0.3rem 0.6rem", fontSize: "0.74rem", color: "#ef4444" }}
                >
                  Remove
                </button>
              )}
            </div>

            {uploadError && (
              <div style={{ fontSize: "0.75rem", color: "#ef4444", marginTop: "0.3rem" }}>
                ⚠️ {uploadError}
              </div>
            )}
          </div>

          {/* Emoji fallback + Badge + Rail + Order */}
          <div style={{ display: "grid", gridTemplateColumns: "90px 1fr 1fr 80px", gap: "0.75rem" }}>
            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                Emoji
              </label>
              <input
                type="text"
                placeholder="🚀"
                value={emoji}
                onChange={(e) => setEmoji(e.target.value)}
                className="url-input"
                style={{ width: "100%", padding: "0.55rem 0.7rem", fontSize: "0.88rem", textAlign: "center" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                Conversion Badge
              </label>
              <input
                type="text"
                maxLength={14}
                placeholder="NEW / FREE / HOT"
                value={badge}
                onChange={(e) => setBadge(e.target.value)}
                className="url-input"
                style={{ width: "100%", padding: "0.55rem 0.7rem", fontSize: "0.84rem" }}
              />
              <div style={{ display: "flex", gap: "0.25rem", flexWrap: "wrap", marginTop: "0.3rem" }}>
                {BADGE_PRESETS.map((b) => (
                  <button
                    key={b || "none"}
                    type="button"
                    onClick={() => setBadge(b)}
                    style={{
                      padding: "0.12rem 0.4rem",
                      fontSize: "0.66rem",
                      borderRadius: "6px",
                      border: badge === b ? "1px solid #ff6600" : "1px solid var(--border-subtle)",
                      background: badge === b ? "rgba(255,102,0,0.16)" : "transparent",
                      color: "var(--text-main)",
                      cursor: "pointer",
                    }}
                  >
                    {b || "None"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                Rail Side
              </label>
              <select
                value={side}
                onChange={(e) => setSide(e.target.value as "left" | "right")}
                className="url-input"
                style={{ width: "100%", padding: "0.55rem 0.7rem", fontSize: "0.86rem" }}
              >
                <option value="left">⬅️ Left Sidebar</option>
                <option value="right">➡️ Right Sidebar</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                Slot #
              </label>
              <input
                type="number"
                min={1}
                max={10}
                value={order}
                onChange={(e) => setOrder(Number(e.target.value) || 1)}
                className="url-input"
                style={{ width: "100%", padding: "0.55rem 0.7rem", fontSize: "0.86rem" }}
              />
            </div>
          </div>

          {/* Conversion Animation Picker */}
          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.35rem" }}>
              Conversion Animation (Live-previewed on the right →)
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))", gap: "0.45rem" }}>
              {ANIMATION_PRESETS.map((preset) => {
                const selected = animation === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setAnimation(preset.id)}
                    style={{
                      textAlign: "left",
                      padding: "0.5rem 0.65rem",
                      borderRadius: "10px",
                      border: selected ? "1.5px solid #ff6600" : "1px solid var(--border-subtle)",
                      background: selected ? "rgba(255, 102, 0, 0.14)" : "rgba(255, 255, 255, 0.02)",
                      color: "var(--text-main)",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ fontSize: "0.78rem", fontWeight: 700 }}>{preset.label}</div>
                    <div style={{ fontSize: "0.66rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>
                      {preset.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Color Presets */}
          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.35rem" }}>
              Card Accent Color
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
              {ACCENT_PRESETS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  onClick={() => setAccentColor(c.hex)}
                  title={c.label}
                  style={{
                    width: "26px",
                    height: "26px",
                    borderRadius: "8px",
                    background: c.hex,
                    border: accentColor === c.hex ? "2px solid #ffffff" : "1px solid rgba(255,255,255,0.2)",
                    boxShadow: accentColor === c.hex ? `0 0 0 2px ${c.hex}` : "none",
                    cursor: "pointer",
                  }}
                />
              ))}
              <input
                type="color"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                style={{ width: "34px", height: "28px", border: "none", background: "transparent", cursor: "pointer" }}
              />
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", marginLeft: "auto", fontSize: "0.82rem", cursor: "pointer" }}>
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                <span>Live on homepage</span>
              </label>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginTop: "0.25rem", flexWrap: "wrap" }}>
            <button
              type="submit"
              disabled={saving || uploadingImg}
              className="primary-btn"
              style={{ padding: "0.6rem 1.25rem", fontSize: "0.88rem" }}
            >
              {saving ? "Saving..." : editingId ? "Save Changes" : "Publish Promo Card"}
            </button>
            {statusMsg && (
              <span style={{ fontSize: "0.82rem", color: "#10b981", fontWeight: "600" }}>{statusMsg}</span>
            )}
          </div>
        </form>

        {/* Live TrustMRR Card Preview */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "0.75rem",
            padding: "1.25rem",
            borderRadius: "14px",
            border: "1px dashed var(--border-subtle)",
            background: "rgba(255,255,255,0.02)",
          }}
        >
          <div style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-muted)", fontWeight: "700" }}>
            Live Animated Card Preview
          </div>
          <div
            className={`sponsor-rail-card ${previewAnimClass}`.trim()}
            style={
              {
                "--ad-rgb": `${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}`,
                width: "215px",
                background: `rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, ${adminTheme === "light" ? 0.1 : 0.17})`,
                border: `1px solid rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, 0.38)`,
              } as React.CSSProperties
            }
          >
            {badge && <span className="sponsor-rail-badge">{badge}</span>}
            <div
              className="sponsor-rail-icon"
              style={{
                background: `rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, 0.28)`,
                border: `1px solid rgba(${previewRgb.r}, ${previewRgb.g}, ${previewRgb.b}, 0.45)`,
              }}
            >
              {logoUrl ? (
                <img src={logoUrl} alt="" className="sponsor-rail-logo-img" />
              ) : emoji ? (
                <span style={{ fontSize: "1.1rem" }}>{emoji}</span>
              ) : (
                <span style={{ fontWeight: 800 }}>{(name || "A").slice(0, 1).toUpperCase()}</span>
              )}
            </div>
            <div className="sponsor-rail-name">{name || "Your App Name"}</div>
            <div className="sponsor-rail-tagline">
              {tagline || "Short punchy pitch that makes users click and try your app."}
            </div>
          </div>
          <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textAlign: "center" }}>
            {side === "left" ? "⬅️ Left" : "➡️ Right"} Rail • Slot #{order} •{" "}
            {ANIMATION_PRESETS.find((p) => p.id === animation)?.label || "Static"}
          </div>
        </div>
      </div>

      {/* Per-Ad Analytics & Management Table */}
      <div className="card" style={{ padding: "1.5rem" }}>
        <div style={{ marginBottom: "1rem" }}>
          <h2 style={{ fontSize: "1.1rem", margin: 0 }}>📊 Promo Cards &amp; Conversion Analytics ({ads.length})</h2>
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", margin: "0.2rem 0 0 0" }}>
            Impressions, clicks, CTR, hover intent, dwell time, and animation performance for every card.
          </p>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.84rem" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
                <th style={{ padding: "0.7rem" }}>App / Card</th>
                <th style={{ padding: "0.7rem" }}>Placement &amp; FX</th>
                <th style={{ padding: "0.7rem" }}>Status</th>
                <th style={{ padding: "0.7rem" }}>Impressions</th>
                <th style={{ padding: "0.7rem" }}>Clicks</th>
                <th style={{ padding: "0.7rem" }}>CTR</th>
                <th style={{ padding: "0.7rem" }}>Hovers</th>
                <th style={{ padding: "0.7rem" }}>Avg Hover</th>
                <th style={{ padding: "0.7rem" }}>Total View</th>
                <th style={{ padding: "0.7rem" }}>Avg Dwell</th>
                <th style={{ padding: "0.7rem" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {ads.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ padding: "2rem", textAlign: "center", color: "var(--text-muted)" }}>
                    No promo cards yet. Click any slot on the canvas above or use the form to publish your first app!
                  </td>
                </tr>
              ) : (
                ads.map((ad) => {
                  const s = ad.stats;
                  const ctr = s.impressions > 0 ? (s.clicks / s.impressions) * 100 : 0;
                  const adAvgHover = s.hoverCount > 0 ? s.totalHoverMs / s.hoverCount : 0;
                  const adAvgDwell = s.impressions > 0 ? s.totalViewMs / s.impressions : 0;
                  const animMeta = ANIMATION_PRESETS.find((p) => p.id === (ad.animation || "none"));

                  return (
                    <tr key={ad.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                      <td style={{ padding: "0.7rem" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                          <span
                            style={{
                              width: "26px",
                              height: "26px",
                              borderRadius: "7px",
                              background: ad.accentColor,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: "0.82rem",
                              overflow: "hidden",
                              flexShrink: 0,
                            }}
                          >
                            {ad.logoUrl ? (
                              <img src={ad.logoUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                            ) : (
                              ad.emoji || ad.name.slice(0, 1).toUpperCase()
                            )}
                          </span>
                          <div>
                            <div style={{ fontWeight: "700", display: "flex", alignItems: "center", gap: "0.35rem" }}>
                              <span>{ad.name}</span>
                              {ad.badge && (
                                <span
                                  style={{
                                    fontSize: "0.6rem",
                                    padding: "0.08rem 0.35rem",
                                    borderRadius: "999px",
                                    background: "rgba(255,102,0,0.18)",
                                    color: "#ff8c42",
                                    fontWeight: 800,
                                  }}
                                >
                                  {ad.badge}
                                </span>
                              )}
                              {topConverterId === ad.id && (
                                <span
                                  style={{
                                    fontSize: "0.62rem",
                                    padding: "0.08rem 0.38rem",
                                    borderRadius: "999px",
                                    background: "rgba(16,185,129,0.2)",
                                    color: "#10b981",
                                    fontWeight: 800,
                                  }}
                                >
                                  🏆 Top CTR
                                </span>
                              )}
                            </div>
                            <a
                              href={ad.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontSize: "0.72rem", color: "var(--text-muted)", textDecoration: "none" }}
                            >
                              {ad.url.replace(/^https?:\/\//, "").slice(0, 34)}
                            </a>
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: "0.7rem", fontSize: "0.76rem" }}>
                        <div>
                          {ad.side === "left" ? "⬅️ Left" : "➡️ Right"} #{ad.order}
                        </div>
                        <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                          {animMeta?.label || "Static"}
                        </div>
                      </td>
                      <td style={{ padding: "0.7rem" }}>
                        <span
                          style={{
                            padding: "0.18rem 0.5rem",
                            borderRadius: "999px",
                            fontSize: "0.72rem",
                            fontWeight: "700",
                            background: ad.active ? "rgba(16, 185, 129, 0.16)" : "rgba(156, 163, 175, 0.16)",
                            color: ad.active ? "#10b981" : "var(--text-muted)",
                          }}
                        >
                          {ad.active ? "Live" : "Paused"}
                        </span>
                      </td>
                      <td style={{ padding: "0.7rem", fontWeight: "700" }}>{s.impressions.toLocaleString()}</td>
                      <td style={{ padding: "0.7rem", fontWeight: "700", color: "#ff6600" }}>{s.clicks.toLocaleString()}</td>
                      <td style={{ padding: "0.7rem", fontWeight: "700", color: ctr >= 2 ? "#10b981" : "var(--text-main)" }}>
                        {ctr.toFixed(2)}%
                      </td>
                      <td style={{ padding: "0.7rem" }}>{s.hoverCount.toLocaleString()}</td>
                      <td style={{ padding: "0.7rem", color: "#a855f7", fontWeight: "600" }}>{formatDurationMs(adAvgHover)}</td>
                      <td style={{ padding: "0.7rem" }}>{formatDurationMs(s.totalViewMs)}</td>
                      <td style={{ padding: "0.7rem", color: "var(--text-muted)" }}>{formatDurationMs(adAvgDwell)}</td>
                      <td style={{ padding: "0.7rem" }}>
                        <div style={{ display: "flex", gap: "0.35rem" }}>
                          <button
                            type="button"
                            className="secondary-btn"
                            onClick={() => startEdit(ad)}
                            style={{ padding: "0.25rem 0.55rem", fontSize: "0.74rem" }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="secondary-btn"
                            onClick={() => handleToggle(ad)}
                            style={{ padding: "0.25rem 0.55rem", fontSize: "0.74rem" }}
                          >
                            {ad.active ? "Pause" : "Resume"}
                          </button>
                          <button
                            type="button"
                            className="secondary-btn"
                            onClick={() => handleDelete(ad)}
                            style={{ padding: "0.25rem 0.55rem", fontSize: "0.74rem", color: "#ef4444" }}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Ad Clicks Event Log */}
      <div className="card" style={{ padding: "1.5rem" }}>
        <div style={{ marginBottom: "1rem" }}>
          <h2 style={{ fontSize: "1.1rem", margin: 0 }}>🖱️ Recent Ad Clicks &amp; Attention Log ({recentClicks.length})</h2>
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", margin: "0.2rem 0 0 0" }}>
            Every outbound click with how long the user hovered and viewed the card before clicking.
          </p>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.82rem" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
                <th style={{ padding: "0.65rem" }}>Time</th>
                <th style={{ padding: "0.65rem" }}>App / Ad</th>
                <th style={{ padding: "0.65rem" }}>Rail</th>
                <th style={{ padding: "0.65rem" }}>Platform</th>
                <th style={{ padding: "0.65rem" }}>Hover Before Click</th>
                <th style={{ padding: "0.65rem" }}>Visible Dwell</th>
                <th style={{ padding: "0.65rem" }}>Country</th>
              </tr>
            </thead>
            <tbody>
              {recentClicks.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: "1.75rem", textAlign: "center", color: "var(--text-muted)" }}>
                    No ad clicks recorded yet. Once users click your promo cards, detailed click timing appears here.
                  </td>
                </tr>
              ) : (
                recentClicks.map((clk) => (
                  <tr key={clk.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                    <td style={{ padding: "0.65rem", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                      {new Date(clk.ts).toLocaleString()}
                    </td>
                    <td style={{ padding: "0.65rem", fontWeight: "700" }}>{clk.adName}</td>
                    <td style={{ padding: "0.65rem" }}>{clk.side === "left" ? "⬅️ Left" : "➡️ Right"}</td>
                    <td style={{ padding: "0.65rem" }}>{clk.platform}</td>
                    <td style={{ padding: "0.65rem", color: "#a855f7", fontWeight: "600" }}>
                      {formatDurationMs(clk.hoverMs)}
                    </td>
                    <td style={{ padding: "0.65rem" }}>{formatDurationMs(clk.viewMs)}</td>
                    <td style={{ padding: "0.65rem", color: "var(--text-muted)" }}>{clk.country || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

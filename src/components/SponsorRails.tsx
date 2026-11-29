"use client";

import { useEffect, useRef, useState } from "react";
import {
  SponsorAd,
  fetchActiveSponsorAds,
  recordAdImpression,
  recordAdEngagement,
  recordAdClick,
  submitFeatureRequest,
} from "../lib/firebase";

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || "#10b981").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 16, g: 185, b: 129 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function SponsorCard({
  ad,
  theme,
  sizeMode = "standard",
}: {
  ad: SponsorAd;
  theme: "dark" | "light";
  sizeMode?: "hero" | "large" | "standard";
}) {
  const cardRef = useRef<HTMLAnchorElement | null>(null);
  const hoverStartRef = useRef<number | null>(null);
  const visibleStartRef = useRef<number | null>(null);
  const pendingHoverMsRef = useRef(0);
  const pendingHoverCountRef = useRef(0);
  const pendingViewMsRef = useRef(0);
  const totalHoverSessionRef = useRef(0);
  const totalViewSessionRef = useRef(0);
  const [hovered, setHovered] = useState(false);

  const flushEngagement = () => {
    if (visibleStartRef.current !== null) {
      const elapsed = Date.now() - visibleStartRef.current;
      pendingViewMsRef.current += elapsed;
      totalViewSessionRef.current += elapsed;
      visibleStartRef.current = document.visibilityState === "visible" ? Date.now() : null;
    }
    if (hoverStartRef.current !== null) {
      const elapsed = Date.now() - hoverStartRef.current;
      pendingHoverMsRef.current += elapsed;
      totalHoverSessionRef.current += elapsed;
      hoverStartRef.current = Date.now();
    }

    const hoverCount = pendingHoverCountRef.current;
    const hoverMs = pendingHoverMsRef.current;
    const viewMs = pendingViewMsRef.current;

    pendingHoverCountRef.current = 0;
    pendingHoverMsRef.current = 0;
    pendingViewMsRef.current = 0;

    if (hoverCount > 0 || hoverMs >= 200 || viewMs >= 1000) {
      recordAdEngagement(ad.id, { hoverCount, hoverMs, viewMs });
    }
  };

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.45) {
            recordAdImpression(ad.id);
            if (visibleStartRef.current === null && document.visibilityState === "visible") {
              visibleStartRef.current = Date.now();
            }
          } else if (visibleStartRef.current !== null) {
            const elapsed = Date.now() - visibleStartRef.current;
            pendingViewMsRef.current += elapsed;
            totalViewSessionRef.current += elapsed;
            visibleStartRef.current = null;
          }
        }
      },
      { threshold: [0.45] }
    );

    observer.observe(el);

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushEngagement();
      } else {
        visibleStartRef.current = Date.now();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const interval = setInterval(() => {
      if (pendingViewMsRef.current >= 15000 || pendingHoverMsRef.current >= 1000) {
        flushEngagement();
      }
    }, 15000);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      observer.disconnect();
      flushEngagement();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ad.id]);

  const { r, g, b } = hexToRgb(ad.accentColor);
  const bgOpacity = theme === "light" ? (hovered ? 0.14 : 0.08) : hovered ? 0.24 : 0.15;
  const borderOpacity = theme === "light" ? (hovered ? 0.45 : 0.25) : hovered ? 0.55 : 0.3;

  const animClass =
    ad.animation && ad.animation !== "none" ? `sponsor-anim-${ad.animation}` : "";
  const sizeClass =
    sizeMode === "hero"
      ? "sponsor-rail-card-hero"
      : sizeMode === "large"
      ? "sponsor-rail-card-large"
      : "";

  return (
    <a
      ref={cardRef}
      href={ad.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`sponsor-rail-card ${sizeClass} ${animClass}`.trim()}
      onMouseEnter={() => {
        setHovered(true);
        hoverStartRef.current = Date.now();
        pendingHoverCountRef.current += 1;
      }}
      onMouseLeave={() => {
        setHovered(false);
        if (hoverStartRef.current !== null) {
          const elapsed = Date.now() - hoverStartRef.current;
          pendingHoverMsRef.current += elapsed;
          totalHoverSessionRef.current += elapsed;
          hoverStartRef.current = null;
        }
        if (pendingHoverMsRef.current >= 300 || pendingHoverCountRef.current > 0) {
          flushEngagement();
        }
      }}
      onClick={() => {
        let currentHover = totalHoverSessionRef.current;
        if (hoverStartRef.current !== null) {
          currentHover += Date.now() - hoverStartRef.current;
        }
        let currentView = totalViewSessionRef.current;
        if (visibleStartRef.current !== null) {
          currentView += Date.now() - visibleStartRef.current;
        }
        recordAdClick(ad, { hoverMs: currentHover, viewMs: currentView });
      }}
      style={
        {
          "--ad-rgb": `${r}, ${g}, ${b}`,
          background:
            sizeMode === "hero"
              ? `linear-gradient(160deg, rgba(${r}, ${g}, ${b}, ${theme === "light" ? 0.14 : 0.28}) 0%, rgba(${r}, ${g}, ${b}, ${theme === "light" ? 0.06 : 0.12}) 100%)`
              : `rgba(${r}, ${g}, ${b}, ${bgOpacity})`,
          border: `1px solid rgba(${r}, ${g}, ${b}, ${sizeMode === "hero" ? borderOpacity + 0.12 : borderOpacity})`,
          boxShadow: hovered
            ? `0 12px 30px rgba(${r}, ${g}, ${b}, 0.28)`
            : sizeMode === "hero"
            ? `0 8px 28px rgba(${r}, ${g}, ${b}, 0.14)`
            : undefined,
        } as React.CSSProperties
      }
    >
      {(ad.badge || sizeMode === "hero") && (
        <span className="sponsor-rail-badge">{ad.badge || "FEATURED"}</span>
      )}
      <div
        className="sponsor-rail-icon"
        style={{
          background: `rgba(${r}, ${g}, ${b}, ${theme === "light" ? 0.18 : 0.28})`,
          border: `1px solid rgba(${r}, ${g}, ${b}, 0.45)`,
          boxShadow: `0 6px 18px rgba(${r}, ${g}, ${b}, 0.22)`,
        }}
      >
        {ad.logoUrl ? (
          <img src={ad.logoUrl} alt={ad.name} className="sponsor-rail-logo-img" />
        ) : ad.emoji ? (
          <span style={{ fontSize: sizeMode === "hero" ? "1.9rem" : sizeMode === "large" ? "1.45rem" : "1.25rem", lineHeight: 1 }}>
            {ad.emoji}
          </span>
        ) : (
          <span
            style={{
              fontWeight: 800,
              fontSize: sizeMode === "hero" ? "1.5rem" : "1.1rem",
              color: theme === "light" ? `rgb(${r},${g},${b})` : "#ffffff",
            }}
          >
            {ad.name.slice(0, 1).toUpperCase()}
          </span>
        )}
      </div>
      <div className="sponsor-rail-name">{ad.name}</div>
      <div className="sponsor-rail-tagline">{ad.tagline}</div>
      <div className="sponsor-rail-cta">
        <span>{sizeMode === "hero" ? "Explore App" : "Visit"}</span>
        <span aria-hidden="true">→</span>
      </div>
    </a>
  );
}

export default function SponsorRails({ theme }: { theme: "dark" | "light" }) {
  const [ads, setAds] = useState<SponsorAd[]>([]);
  const [showFeatureModal, setShowFeatureModal] = useState(false);
  const [frTitle, setFrTitle] = useState("");
  const [frDetails, setFrDetails] = useState("");
  const [frContact, setFrContact] = useState("");
  const [frSubmitting, setFrSubmitting] = useState(false);
  const [frDone, setFrDone] = useState(false);
  const [frError, setFrError] = useState("");

  useEffect(() => {
    let mounted = true;
    fetchActiveSponsorAds().then((items) => {
      if (mounted) setAds(items);
    });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleSubmitFeature(e: React.FormEvent) {
    e.preventDefault();
    if (!frTitle.trim()) return;
    setFrSubmitting(true);
    setFrError("");
    try {
      await submitFeatureRequest({
        title: frTitle,
        details: frDetails,
        contact: frContact,
      });
      setFrDone(true);
      setFrTitle("");
      setFrDetails("");
      setFrContact("");
    } catch (err: any) {
      setFrError(err?.message || "Could not submit right now. Try emailing directly below.");
    } finally {
      setFrSubmitting(false);
    }
  }

  const leftAds = ads.filter((a) => a.side === "left").slice(0, 5);
  const rightAds = ads.filter((a) => a.side === "right").slice(0, 5);

  const leftSizeMode: "hero" | "large" | "standard" =
    leftAds.length === 1 ? "hero" : leftAds.length === 2 ? "large" : "standard";
  const rightSizeMode: "hero" | "large" | "standard" =
    rightAds.length === 1 ? "hero" : rightAds.length === 2 ? "large" : "standard";

  const openFeatureModal = () => {
    setFrDone(false);
    setFrError("");
    setShowFeatureModal(true);
  };

  return (
    <>
      {/* Wide-screen Fixed Left Rail (TrustMRR-style, auto-scales for prominence) */}
      {leftAds.length > 0 && (
        <aside className="sponsor-rail sponsor-rail-left" aria-label="Featured Apps">
          {leftAds.map((ad) => (
            <SponsorCard key={ad.id} ad={ad} theme={theme} sizeMode={leftSizeMode} />
          ))}
        </aside>
      )}

      {/* Wide-screen Fixed Right Rail (Always includes Request a New Feature button) */}
      <aside className="sponsor-rail sponsor-rail-right" aria-label="Featured Apps & Feature Requests">
        {rightAds.map((ad) => (
          <SponsorCard key={ad.id} ad={ad} theme={theme} sizeMode={rightSizeMode} />
        ))}
        <button
          type="button"
          onClick={openFeatureModal}
          className="sponsor-rail-advertise"
          style={{ width: "100%", fontFamily: "inherit", cursor: "pointer" }}
        >
          <span style={{ fontSize: "1.15rem" }}>💡</span>
          <span className="sponsor-rail-adv-title">Request a New Feature</span>
          <span className="sponsor-rail-adv-sub">
            Tell us what site or tool to add next
          </span>
        </button>
      </aside>

      {/* Compact Horizontal Strip for smaller screens (< 1340px) */}
      <section className="sponsor-mobile-strip" aria-label="Featured Apps">
        {ads.length > 0 && (
          <>
            <div className="sponsor-mobile-label">Featured Apps &amp; Sponsors</div>
            <div className={`sponsor-mobile-grid ${ads.length === 1 ? "sponsor-mobile-single" : ""}`}>
              {ads.slice(0, 6).map((ad) => (
                <SponsorCard
                  key={`m_${ad.id}`}
                  ad={ad}
                  theme={theme}
                  sizeMode={ads.length === 1 ? "large" : "standard"}
                />
              ))}
            </div>
          </>
        )}
        <div style={{ display: "flex", justifyContent: "center", marginTop: ads.length > 0 ? "0.85rem" : "0" }}>
          <button
            type="button"
            onClick={openFeatureModal}
            className="sponsor-rail-advertise"
            style={{ padding: "0.75rem 1.25rem", width: "100%", maxWidth: "360px", fontFamily: "inherit", cursor: "pointer" }}
          >
            <span style={{ fontSize: "1.05rem" }}>💡</span>
            <span className="sponsor-rail-adv-title">Request a New Feature</span>
            <span className="sponsor-rail-adv-sub">Suggest a platform, format, or idea</span>
          </button>
        </div>
      </section>

      {/* Feature Request Modal */}
      {showFeatureModal && (
        <div
          className="modal-overlay fade-in"
          onClick={() => setShowFeatureModal(false)}
          style={{ zIndex: 9500 }}
        >
          <div
            className="modal-card card slide-down"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "480px" }}
          >
            <div className="modal-header">
              <h2>💡 Request a New Feature</h2>
              <button
                type="button"
                className="icon-btn close-modal-btn"
                onClick={() => setShowFeatureModal(false)}
              >
                ✕
              </button>
            </div>
            <div className="modal-body">
              {frDone ? (
                <div style={{ textAlign: "center", padding: "1.25rem 0.5rem" }}>
                  <div style={{ fontSize: "2.4rem", marginBottom: "0.5rem" }}>🎉</div>
                  <h3 style={{ margin: "0 0 0.4rem" }}>Feature Request Received!</h3>
                  <p style={{ color: "var(--text-muted)", fontSize: "0.88rem", marginBottom: "1rem" }}>
                    Thanks for helping shape Universal Media Grabber. We review every request directly!
                  </p>
                  <button
                    type="button"
                    className="primary-btn sm-btn"
                    onClick={() => setShowFeatureModal(false)}
                  >
                    Back to Grabber
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmitFeature} style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                      Feature / Platform Idea *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      placeholder="e.g. Support Spotify playlists / 4K MKV downloads"
                      value={frTitle}
                      onChange={(e) => setFrTitle(e.target.value)}
                      className="url-input"
                      style={{ width: "100%", padding: "0.65rem 0.85rem", fontSize: "0.88rem" }}
                    />
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                      Details or Example Link (Optional)
                    </label>
                    <textarea
                      rows={3}
                      maxLength={1200}
                      placeholder="Tell us how you'd like it to work or paste an example URL..."
                      value={frDetails}
                      onChange={(e) => setFrDetails(e.target.value)}
                      className="url-input"
                      style={{ width: "100%", padding: "0.65rem 0.85rem", fontSize: "0.85rem", resize: "vertical" }}
                    />
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                      Your Email or Handle (Optional, if you want a reply)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      placeholder="you@example.com"
                      value={frContact}
                      onChange={(e) => setFrContact(e.target.value)}
                      className="url-input"
                      style={{ width: "100%", padding: "0.6rem 0.85rem", fontSize: "0.85rem" }}
                    />
                  </div>

                  {frError && (
                    <div style={{ fontSize: "0.8rem", color: "#ef4444" }}>
                      ⚠️ {frError}
                    </div>
                  )}

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginTop: "0.25rem" }}>
                    <a
                      href={`mailto:belloimam431@gmail.com?subject=${encodeURIComponent(
                        `Feature Request: ${frTitle || "Media Grabber"}`
                      )}&body=${encodeURIComponent(frDetails || "")}`}
                      style={{ fontSize: "0.78rem", color: "var(--text-muted)", textDecoration: "underline" }}
                    >
                      Or email directly ↗
                    </a>
                    <button
                      type="submit"
                      disabled={frSubmitting || !frTitle.trim()}
                      className="primary-btn sm-btn"
                    >
                      {frSubmitting ? "Sending..." : "Submit Feature Request"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}


"use client";

import { useEffect, useRef, useState } from "react";
import {
  SponsorAd,
  fetchActiveSponsorAds,
  recordAdImpression,
  recordAdEngagement,
  recordAdClick,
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

  useEffect(() => {
    let mounted = true;
    fetchActiveSponsorAds().then((items) => {
      if (mounted) setAds(items);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const leftAds = ads.filter((a) => a.side === "left").slice(0, 5);
  const rightAds = ads.filter((a) => a.side === "right").slice(0, 5);
  const totalSpots = 10;
  const spotsLeft = Math.max(0, totalSpots - ads.length);

  if (ads.length === 0) return null;

  const leftSizeMode: "hero" | "large" | "standard" =
    leftAds.length === 1 ? "hero" : leftAds.length === 2 ? "large" : "standard";
  const rightSizeMode: "hero" | "large" | "standard" =
    rightAds.length === 1 ? "hero" : rightAds.length === 2 ? "large" : "standard";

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

      {/* Wide-screen Fixed Right Rail (TrustMRR-style, auto-scales for prominence) */}
      {(rightAds.length > 0 || spotsLeft > 0) && (
        <aside className="sponsor-rail sponsor-rail-right" aria-label="Sponsored Apps">
          {rightAds.map((ad) => (
            <SponsorCard key={ad.id} ad={ad} theme={theme} sizeMode={rightSizeMode} />
          ))}
          {spotsLeft > 0 && (
            <a
              href="mailto:belloimam431@gmail.com?subject=Promote%20App%20on%20Media%20Grabber"
              className="sponsor-rail-advertise"
            >
              <span style={{ fontSize: "1.05rem" }}>📣</span>
              <span className="sponsor-rail-adv-title">Advertise Here</span>
              <span className="sponsor-rail-adv-sub">
                {spotsLeft}/{totalSpots} spots left
              </span>
            </a>
          )}
        </aside>
      )}

      {/* Compact Horizontal Strip for smaller screens (< 1340px) */}
      <section className="sponsor-mobile-strip" aria-label="Featured Apps">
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
      </section>
    </>
  );
}


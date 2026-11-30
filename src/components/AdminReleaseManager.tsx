"use client";

import { useState } from "react";
import {
  AppReleaseConfig,
  DEFAULT_APP_RELEASE_CONFIG,
  FeatureRequestItem,
  UserProfile,
  saveAppReleaseConfig,
} from "../lib/firebase";
import { APP_VERSION, compareSemver } from "../lib/update-status";

export default function AdminReleaseManager({
  initialConfig,
  featureRequests = [],
  users = [],
  onFilterOutdatedUsers,
  onReload,
}: {
  initialConfig: AppReleaseConfig;
  featureRequests?: FeatureRequestItem[];
  users?: UserProfile[];
  onFilterOutdatedUsers?: () => void;
  onReload: () => Promise<void>;
}) {
  const [forceUpdateEnabled, setForceUpdateEnabled] = useState(
    initialConfig.forceUpdateEnabled
  );
  const [minRequiredVersion, setMinRequiredVersion] = useState(
    initialConfig.minRequiredVersion || APP_VERSION
  );
  const [latestVersion, setLatestVersion] = useState(
    initialConfig.latestVersion || APP_VERSION
  );
  const [title, setTitle] = useState(
    initialConfig.title || DEFAULT_APP_RELEASE_CONFIG.title
  );
  const [message, setMessage] = useState(
    initialConfig.message || DEFAULT_APP_RELEASE_CONFIG.message
  );
  const [storeUrl, setStoreUrl] = useState(
    initialConfig.storeUrl || DEFAULT_APP_RELEASE_CONFIG.storeUrl
  );
  const [storeDeepLink, setStoreDeepLink] = useState(
    initialConfig.storeDeepLink || DEFAULT_APP_RELEASE_CONFIG.storeDeepLink
  );
  const [directReleaseUrl, setDirectReleaseUrl] = useState(
    initialConfig.directReleaseUrl || DEFAULT_APP_RELEASE_CONFIG.directReleaseUrl
  );
  const [applyOnWebToo, setApplyOnWebToo] = useState(Boolean(initialConfig.applyOnWebToo));

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  async function handleSave(e?: React.FormEvent, overrideForce?: boolean) {
    if (e) e.preventDefault();
    setSaving(true);
    setStatusMsg("");
    const nextForce = overrideForce !== undefined ? overrideForce : forceUpdateEnabled;
    if (overrideForce !== undefined) setForceUpdateEnabled(nextForce);

    try {
      await saveAppReleaseConfig({
        minRequiredVersion,
        latestVersion,
        forceUpdateEnabled: nextForce,
        title,
        message,
        storeUrl,
        storeDeepLink,
        directReleaseUrl,
        applyOnWebToo,
      });
      setStatusMsg(
        nextForce
          ? `✅ Saved! Any desktop app below v${minRequiredVersion} is now MANDATED to update via Microsoft Store.`
          : "✅ Saved! Mandatory update gate is currently paused (silent background updates still run)."
      );
      await onReload();
    } catch (err: any) {
      setStatusMsg(`Error: ${err?.message || err}`);
    } finally {
      setSaving(false);
    }
  }

  const wouldBlockCurrent =
    forceUpdateEnabled && compareSemver(APP_VERSION, minRequiredVersion) < 0;

  // Version breakdown across desktop/all users
  const targetVer =
    compareSemver(latestVersion || APP_VERSION, APP_VERSION) >= 0
      ? latestVersion || APP_VERSION
      : APP_VERSION;
  const desktopUsers = users.filter(
    (u) =>
      u.platform?.toLowerCase().includes("tauri") ||
      u.platform?.toLowerCase().includes("desktop") ||
      (u.userAgent && u.userAgent.toLowerCase().includes("tauri"))
  );
  const versionMap = new Map<string, { version: string; total: number; desktop: number }>();
  let onLatestCount = 0;
  let outdatedKnownCount = 0;
  let legacyUnknownCount = 0;
  users.forEach((u) => {
    const isDesk =
      u.platform?.toLowerCase().includes("tauri") ||
      u.platform?.toLowerCase().includes("desktop") ||
      (u.userAgent && u.userAgent.toLowerCase().includes("tauri"));
    const v = u.appVersion ? u.appVersion.replace(/^app-v|^v/i, "") : "";
    const key = v ? `v${v}` : "Legacy / Pre-v0.3.1";
    const row = versionMap.get(key) || { version: key, total: 0, desktop: 0 };
    row.total++;
    if (isDesk) row.desktop++;
    versionMap.set(key, row);

    if (!v) {
      legacyUnknownCount++;
    } else if (compareSemver(v, targetVer) >= 0) {
      onLatestCount++;
    } else {
      outdatedKnownCount++;
    }
  });
  const versionRows = Array.from(versionMap.values()).sort((a, b) => b.total - a.total);
  const notOnLatestCount = outdatedKnownCount + legacyUnknownCount;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.75rem", marginBottom: "2rem" }}>
      {/* Live App Version Adoption Strip */}
      <div className="card" style={{ padding: "1.25rem 1.5rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.9rem" }}>
          <div>
            <h3 style={{ fontSize: "1.05rem", margin: 0 }}>
              📦 Installed App Versions Across Users ({users.length} total • {desktopUsers.length} desktop)
            </h3>
            <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", margin: "0.2rem 0 0 0" }}>
              Comparing against target version <strong>v{targetVer}</strong>
            </p>
          </div>
          {onFilterOutdatedUsers && (
            <button
              type="button"
              onClick={onFilterOutdatedUsers}
              className="secondary-btn"
              style={{
                padding: "0.42rem 0.9rem",
                fontSize: "0.8rem",
                borderColor: notOnLatestCount > 0 ? "rgba(255, 102, 0, 0.45)" : undefined,
                color: notOnLatestCount > 0 ? "#ff6600" : undefined,
              }}
            >
              🔍 Inspect {notOnLatestCount} Not-on-Latest Users in Registry →
            </button>
          )}
        </div>

        <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
          <div style={{ padding: "0.6rem 0.9rem", borderRadius: "10px", background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.25)", fontSize: "0.8rem" }}>
            ✅ On Latest (v{targetVer}+): <strong style={{ color: "#10b981" }}>{onLatestCount}</strong>
          </div>
          <div style={{ padding: "0.6rem 0.9rem", borderRadius: "10px", background: "rgba(239, 68, 68, 0.1)", border: "1px solid rgba(239, 68, 68, 0.25)", fontSize: "0.8rem" }}>
            ⚠️ Strictly Outdated (&lt; v{targetVer}): <strong style={{ color: "#ef4444" }}>{outdatedKnownCount}</strong>
          </div>
          <div style={{ padding: "0.6rem 0.9rem", borderRadius: "10px", background: "rgba(245, 158, 11, 0.1)", border: "1px solid rgba(245, 158, 11, 0.25)", fontSize: "0.8rem" }}>
            ❓ Legacy (No Version Logged Yet): <strong style={{ color: "#f59e0b" }}>{legacyUnknownCount}</strong>
          </div>
          {versionRows.map((vr) => (
            <div
              key={vr.version}
              style={{
                padding: "0.6rem 0.9rem",
                borderRadius: "10px",
                background: "rgba(255, 255, 255, 0.04)",
                border: "1px solid var(--border-subtle)",
                fontSize: "0.8rem",
              }}
            >
              <strong>{vr.version}</strong>: {vr.total} users ({vr.desktop} desktop)
            </div>
          ))}
        </div>
      </div>
      {/* Status Banner */}
      <div
        className="card"
        style={{
          padding: "1.4rem 1.6rem",
          border: forceUpdateEnabled
            ? "1px solid rgba(255, 102, 0, 0.45)"
            : "1px solid rgba(16, 185, 129, 0.3)",
          background: forceUpdateEnabled
            ? "linear-gradient(135deg, rgba(255, 102, 0, 0.12), rgba(239, 68, 68, 0.06))"
            : "linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(59, 130, 246, 0.05))",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "1rem",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
            <span style={{ fontSize: "1.15rem", fontWeight: 800 }}>
              {forceUpdateEnabled
                ? `🚨 Mandatory Update Gate: ACTIVE (Min v${minRequiredVersion})`
                : `🟢 Mandatory Update Gate: OFF (Silent Auto-Updates Active)`}
            </span>
            <span
              style={{
                fontSize: "0.72rem",
                padding: "0.2rem 0.55rem",
                borderRadius: "999px",
                background: "rgba(255,255,255,0.08)",
                fontWeight: 700,
              }}
            >
              Current Bundled Version: v{APP_VERSION}
            </span>
          </div>
          <p style={{ fontSize: "0.84rem", color: "var(--text-muted)", margin: "0.3rem 0 0 0" }}>
            When active, any user running an older version gets a full-screen blocking popup directing them to the Microsoft Store before they can use the app.
          </p>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => handleSave(undefined, !forceUpdateEnabled)}
          className={forceUpdateEnabled ? "secondary-btn" : "primary-btn"}
          style={{
            padding: "0.65rem 1.2rem",
            fontSize: "0.86rem",
            fontWeight: 700,
            borderColor: forceUpdateEnabled ? "#ef4444" : undefined,
            color: forceUpdateEnabled ? "#ef4444" : undefined,
          }}
        >
          {forceUpdateEnabled ? "⏸️ Disable Force Gate" : "🚨 Enable Mandatory Update Gate"}
        </button>
      </div>

      {/* Config Form + Live Popup Preview */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
          gap: "1.5rem",
          alignItems: "start",
        }}
      >
        <form onSubmit={(e) => handleSave(e)} className="card" style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
          <h2 style={{ fontSize: "1.15rem", margin: 0 }}>⚙️ Version Policy &amp; Store Redirect Settings</h2>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.85rem" }}>
            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                Minimum Required Version *
              </label>
              <input
                type="text"
                required
                placeholder="0.3.2"
                value={minRequiredVersion}
                onChange={(e) => setMinRequiredVersion(e.target.value)}
                className="url-input"
                style={{ width: "100%", padding: "0.6rem 0.8rem", fontSize: "0.9rem" }}
              />
              <span style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                Versions lower than this will be blocked
              </span>
            </div>

            <div>
              <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
                Latest Store / Release Version *
              </label>
              <input
                type="text"
                required
                placeholder="0.3.2"
                value={latestVersion}
                onChange={(e) => setLatestVersion(e.target.value)}
                className="url-input"
                style={{ width: "100%", padding: "0.6rem 0.8rem", fontSize: "0.9rem" }}
              />
              <span style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                Displayed in the popup badge
              </span>
            </div>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
              Modal Heading
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="url-input"
              style={{ width: "100%", padding: "0.6rem 0.8rem", fontSize: "0.88rem" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
              User Message / Why They Must Update
            </label>
            <textarea
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="url-input"
              style={{ width: "100%", padding: "0.6rem 0.8rem", fontSize: "0.85rem", resize: "vertical" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
              Microsoft Store Web URL
            </label>
            <input
              type="url"
              value={storeUrl}
              onChange={(e) => setStoreUrl(e.target.value)}
              className="url-input"
              style={{ width: "100%", padding: "0.55rem 0.8rem", fontSize: "0.82rem" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
              Microsoft Store Native App Deep Link (Opens Windows Store directly)
            </label>
            <input
              type="text"
              value={storeDeepLink}
              onChange={(e) => setStoreDeepLink(e.target.value)}
              className="url-input"
              style={{ width: "100%", padding: "0.55rem 0.8rem", fontSize: "0.82rem" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
              Fallback GitHub Releases URL (For non-Store / Mac / Linux)
            </label>
            <input
              type="url"
              value={directReleaseUrl}
              onChange={(e) => setDirectReleaseUrl(e.target.value)}
              className="url-input"
              style={{ width: "100%", padding: "0.55rem 0.8rem", fontSize: "0.82rem" }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", padding: "0.65rem 0.85rem", borderRadius: "10px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-subtle)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.84rem", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={forceUpdateEnabled}
                onChange={(e) => setForceUpdateEnabled(e.target.checked)}
              />
              <span><strong>Mandate update</strong> (block older desktop apps below v{minRequiredVersion})</span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.8rem", color: "var(--text-muted)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={applyOnWebToo}
                onChange={(e) => setApplyOnWebToo(e.target.checked)}
              />
              <span>Also show popup on Web Browser (not recommended unless migrating users to Desktop)</span>
            </label>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.85rem", flexWrap: "wrap" }}>
            <button type="submit" disabled={saving} className="primary-btn" style={{ padding: "0.65rem 1.35rem", fontSize: "0.9rem" }}>
              {saving ? "Saving..." : "💾 Save Update Policy"}
            </button>
            {statusMsg && (
              <span style={{ fontSize: "0.82rem", color: statusMsg.startsWith("Error") ? "#ef4444" : "#10b981", fontWeight: 600 }}>
                {statusMsg}
              </span>
            )}
          </div>
        </form>

        {/* Live Popup Preview */}
        <div className="card" style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1rem", alignItems: "center" }}>
          <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: "0.8rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)" }}>
              Live User Screen Preview
            </span>
            <span style={{ fontSize: "0.74rem", fontWeight: 700, color: wouldBlockCurrent ? "#ff6600" : "#10b981" }}>
              {wouldBlockCurrent
                ? `Would block v${APP_VERSION} right now`
                : `v${APP_VERSION} passes check`}
            </span>
          </div>

          <div className="force-update-modal" style={{ position: "relative", maxWidth: "100%", boxShadow: "0 20px 50px rgba(0,0,0,0.45)" }}>
            <div className="force-update-icon-ring">🚀</div>

            <div className="force-update-version-row">
              <span className="force-update-badge current">Installed: v{APP_VERSION}</span>
              <span style={{ opacity: 0.5 }}>→</span>
              <span className="force-update-badge required">Required: v{latestVersion || minRequiredVersion}+</span>
            </div>

            <h3 className="force-update-heading" style={{ fontSize: "1.3rem" }}>
              {title || "Required Update Available"}
            </h3>

            <p className="force-update-desc" style={{ fontSize: "0.84rem" }}>
              {message}
            </p>

            <div className="force-update-actions">
              <a
                href={storeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="primary-btn force-update-primary-btn"
                style={{ textDecoration: "none", display: "inline-flex", justifyContent: "center" }}
              >
                🛍️ Download Update on Microsoft Store
              </a>
              <div className="force-update-secondary-row">
                <a
                  href={directReleaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="secondary-btn"
                  style={{ fontSize: "0.76rem", padding: "0.45rem 0.75rem", textDecoration: "none" }}
                >
                  ⬇️ Direct Installer (GitHub)
                </a>
                <span className="secondary-btn" style={{ fontSize: "0.76rem", padding: "0.45rem 0.75rem", opacity: 0.7 }}>
                  🔄 Re-check Status
                </span>
              </div>
            </div>
          </div>

          {/* GitHub CI Signing Setup Reminder */}
          <div
            style={{
              width: "100%",
              padding: "0.9rem 1rem",
              borderRadius: "10px",
              background: "rgba(59, 130, 246, 0.08)",
              border: "1px solid rgba(59, 130, 246, 0.24)",
              fontSize: "0.76rem",
              lineHeight: 1.55,
              color: "var(--text-muted)",
            }}
          >
            <div style={{ fontWeight: 700, color: "#3b82f6", marginBottom: "0.3rem" }}>
              🔐 Signed Silent Updates Setup (Non-Store Installs)
            </div>
            <div>
              1. Add <code>TAURI_SIGNING_PRIVATE_KEY</code> in GitHub Repo → Settings → Secrets → Actions (from <code>~/.tauri/media-grabber.key</code>).
            </div>
            <div>
              2. Matching public key is already configured in <code>src-tauri/tauri.conf.json</code>.
            </div>
            <div>
              3. Store builds (<code>WindowsApps</code>) automatically skip silent <code>.exe</code> updates and use this Mandatory Store Gate instead.
            </div>
          </div>
        </div>
      </div>

      {/* User Feature Requests Inbox */}
      <div className="card" style={{ padding: "1.5rem" }}>
        <div style={{ marginBottom: "1rem" }}>
          <h2 style={{ fontSize: "1.1rem", margin: 0 }}>
            💡 User Feature Requests ({featureRequests.length})
          </h2>
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", margin: "0.2rem 0 0 0" }}>
            Submitted directly from the sidebar &ldquo;Request a New Feature&rdquo; button.
          </p>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.84rem" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
                <th style={{ padding: "0.65rem" }}>Time</th>
                <th style={{ padding: "0.65rem" }}>Feature Idea</th>
                <th style={{ padding: "0.65rem" }}>Details</th>
                <th style={{ padding: "0.65rem" }}>Contact</th>
                <th style={{ padding: "0.65rem" }}>Platform / Country</th>
              </tr>
            </thead>
            <tbody>
              {featureRequests.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: "1.75rem", textAlign: "center", color: "var(--text-muted)" }}>
                    No feature requests submitted yet.
                  </td>
                </tr>
              ) : (
                featureRequests.map((fr) => (
                  <tr key={fr.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                    <td style={{ padding: "0.65rem", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                      {new Date(fr.ts).toLocaleString()}
                    </td>
                    <td style={{ padding: "0.65rem", fontWeight: 700 }}>{fr.title}</td>
                    <td style={{ padding: "0.65rem", maxWidth: "360px", color: "var(--text-muted)" }}>
                      {fr.details || "—"}
                    </td>
                    <td style={{ padding: "0.65rem" }}>{fr.contact || "—"}</td>
                    <td style={{ padding: "0.65rem", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                      {fr.platform}{fr.country ? ` • ${fr.country}` : ""}
                    </td>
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


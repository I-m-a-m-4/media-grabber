"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  APP_VERSION,
  compareSemver,
  onManualUpdateCheckRequested,
  onRestartRequested,
  publishUpdate,
  resetUpdate,
  useUpdateStatus,
} from "../lib/update-status";
import {
  AppReleaseConfig,
  DEFAULT_APP_RELEASE_CONFIG,
  fetchAppReleaseConfig,
} from "../lib/firebase";

export function TauriUpdater() {
  const pathname = usePathname();
  const updateState = useUpdateStatus();
  const updateRef = useRef<any>(null);
  const readyRef = useRef(false);
  const isStoreBuildRef = useRef(false);

  const [releaseConfig, setReleaseConfig] = useState<AppReleaseConfig>(DEFAULT_APP_RELEASE_CONFIG);
  const [checkingAgain, setCheckingAgain] = useState(false);

  const isTauriEnv =
    typeof window !== "undefined" &&
    Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__);

  const isAdminRoute = pathname?.startsWith("/admin");

  const handleRestart = async () => {
    publishUpdate({ restarting: true });
    try {
      if (updateRef.current && typeof updateRef.current.install === "function") {
        await updateRef.current.install();
      }
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (err) {
      console.error("Failed to install and relaunch:", err);
      try {
        const { relaunch } = await import("@tauri-apps/plugin-process");
        await relaunch();
      } catch {
        window.location.reload();
      }
    } finally {
      publishUpdate({ restarting: false });
    }
  };

  const refreshReleaseConfig = async () => {
    setCheckingAgain(true);
    try {
      const cfg = await fetchAppReleaseConfig();
      setReleaseConfig(cfg);
    } finally {
      setCheckingAgain(false);
    }
  };

  useEffect(() => {
    // Poll remote Force Update Gate config on mount, every 5 mins, and on window focus
    refreshReleaseConfig();
    const cfgInterval = setInterval(refreshReleaseConfig, 5 * 60 * 1000);
    const onFocus = () => {
      void refreshReleaseConfig();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      clearInterval(cfgInterval);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    if (!isTauriEnv) return;

    onRestartRequested(handleRestart);

    const checkForUpdates = async (forcePromptIfReady = false): Promise<{
      available: boolean;
      version?: string;
      message: string;
    }> => {
      // Detect Microsoft Store (WindowsApps) sandbox installs so external EXE auto-updater never collides
      try {
        const { resourceDir } = await import("@tauri-apps/api/path");
        const res = await resourceDir();
        if (res && /windowsapps/i.test(res)) {
          isStoreBuildRef.current = true;
          publishUpdate({ isStoreBuild: true });
          return {
            available: false,
            version: APP_VERSION,
            message: "Microsoft Store manages updates automatically for this installation.",
          };
        }
      } catch {}

      if (readyRef.current && !forcePromptIfReady) {
        return {
          available: true,
          version: updateRef.current?.version,
          message: `v${updateRef.current?.version || "new"} ready to restart!`,
        };
      }

      try {
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check();
        if (!update) {
          resetUpdate();
          return {
            available: false,
            version: APP_VERSION,
            message: `You're on the latest version (v${APP_VERSION}).`,
          };
        }

        updateRef.current = update;
        publishUpdate({ phase: "downloading", version: update.version, progress: 0 });

        let downloaded = 0;
        let totalSize: number | null = null;

        // Silent background download; waits for user click on Restart before calling install()
        await update.download((event: any) => {
          switch (event.event) {
            case "Started":
              totalSize = event.data?.contentLength ?? null;
              break;
            case "Progress":
              downloaded += event.data?.chunkLength || 0;
              if (totalSize && totalSize > 0) {
                publishUpdate({
                  progress: Math.min(99, Math.round((downloaded / totalSize) * 100)),
                });
              }
              break;
            case "Finished":
              readyRef.current = true;
              publishUpdate({ phase: "ready", progress: 100 });
              break;
          }
        });

        readyRef.current = true;
        publishUpdate({ phase: "ready", progress: 100 });
        return {
          available: true,
          version: update.version,
          message: `v${update.version} downloaded and ready to install!`,
        };
      } catch (error) {
        console.warn("Update check failed or no latest.json available yet:", error);
        resetUpdate();
        return {
          available: false,
          version: APP_VERSION,
          message: `Could not reach update feed (v${APP_VERSION}).`,
        };
      }
    };

    onManualUpdateCheckRequested(() => checkForUpdates(false));
    void checkForUpdates();
    const interval = setInterval(() => {
      void checkForUpdates();
    }, 3600000); // Hourly silent background check

    return () => {
      clearInterval(interval);
      onRestartRequested(null);
      onManualUpdateCheckRequested(null);
    };
  }, [isTauriEnv]);

  // Mandatory Update Gate Evaluation (never locks out the /admin dashboard!)
  const isOutdated =
    releaseConfig.forceUpdateEnabled &&
    compareSemver(APP_VERSION, releaseConfig.minRequiredVersion) < 0;

  const shouldBlockApp =
    !isAdminRoute &&
    isOutdated &&
    (isTauriEnv || releaseConfig.applyOnWebToo);

  async function openMicrosoftStore() {
    const deepLink = releaseConfig.storeDeepLink || "ms-windows-store://pdp/?ProductId=9P7X3BD8387Q";
    const webUrl = releaseConfig.storeUrl || "https://apps.microsoft.com/detail/9P7X3BD8387Q";

    if (isTauriEnv) {
      try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        try {
          await openUrl(deepLink);
          return;
        } catch {
          await openUrl(webUrl);
          return;
        }
      } catch {}
    }

    window.open(webUrl, "_blank", "noopener,noreferrer");
  }

  async function openDirectRelease() {
    const relUrl =
      releaseConfig.directReleaseUrl ||
      "https://github.com/I-m-a-m-4/media-grabber/releases/latest";
    if (isTauriEnv) {
      try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(relUrl);
        return;
      } catch {}
    }
    window.open(relUrl, "_blank", "noopener,noreferrer");
  }

  if (!shouldBlockApp) return null;

  return (
    <div
      className="force-update-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="force-update-title"
    >
      <div className="force-update-modal">
        <div className="force-update-icon-ring">🚀</div>

        <div className="force-update-version-row">
          <span className="force-update-badge current">Installed: v{APP_VERSION}</span>
          <span style={{ opacity: 0.5 }}>→</span>
          <span className="force-update-badge required">
            Required: v{releaseConfig.latestVersion || releaseConfig.minRequiredVersion}+
          </span>
        </div>

        <h2 id="force-update-title" className="force-update-heading">
          {releaseConfig.title || "Required Update Available"}
        </h2>

        <p className="force-update-desc">{releaseConfig.message}</p>

        <div className="force-update-actions">
          {updateState.phase === "ready" && !updateState.isStoreBuild ? (
            <button
              type="button"
              onClick={handleRestart}
              disabled={updateState.restarting}
              className="primary-btn force-update-primary-btn"
            >
              {updateState.restarting
                ? "Installing & Restarting..."
                : `⚡ Install v${updateState.version} & Restart Now`}
            </button>
          ) : (
            <button
              type="button"
              onClick={openMicrosoftStore}
              className="primary-btn force-update-primary-btn"
            >
              🛍️ Download Update on Microsoft Store
            </button>
          )}

          <div className="force-update-secondary-row">
            <button
              type="button"
              onClick={openDirectRelease}
              className="secondary-btn"
              style={{ fontSize: "0.8rem", padding: "0.5rem 0.9rem" }}
            >
              ⬇️ Direct Installer (GitHub)
            </button>
            <button
              type="button"
              onClick={refreshReleaseConfig}
              disabled={checkingAgain}
              className="secondary-btn"
              style={{ fontSize: "0.8rem", padding: "0.5rem 0.9rem" }}
            >
              {checkingAgain ? "Checking..." : "🔄 Re-check Status"}
            </button>
          </div>
        </div>

        <p className="force-update-footnote">
          Universal Media Grabber • Update required to continue using the app
        </p>
      </div>
    </div>
  );
}


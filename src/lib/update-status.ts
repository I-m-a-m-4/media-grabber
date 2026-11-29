"use client";

import { useSyncExternalStore } from "react";
import pkg from "../../package.json";

export const APP_VERSION: string = pkg.version || "0.3.1";
export const MS_STORE_PRODUCT_ID = "9P7X3BD8387Q";
export const MS_STORE_WEB_URL = `https://apps.microsoft.com/detail/${MS_STORE_PRODUCT_ID}`;
export const MS_STORE_DEEP_LINK = `ms-windows-store://pdp/?ProductId=${MS_STORE_PRODUCT_ID}`;
export const GITHUB_RELEASES_URL = "https://github.com/I-m-a-m-4/media-grabber/releases/latest";

export type UpdatePhase = "idle" | "downloading" | "ready";

export type UpdateSnapshot = {
  phase: UpdatePhase;
  version: string;
  progress: number;
  restarting: boolean;
  isStoreBuild: boolean;
};

const IDLE: UpdateSnapshot = {
  phase: "idle",
  version: "",
  progress: 0,
  restarting: false,
  isStoreBuild: false,
};

let snapshot: UpdateSnapshot = IDLE;
const listeners = new Set<() => void>();
let restartHandler: (() => Promise<void>) | null = null;
let manualCheckHandler: (() => Promise<{ available: boolean; version?: string; message: string }>) | null = null;

function emit() {
  listeners.forEach((listener) => listener());
}

export function publishUpdate(patch: Partial<UpdateSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function resetUpdate() {
  snapshot = { ...IDLE, isStoreBuild: snapshot.isStoreBuild };
  emit();
}

export function onRestartRequested(handler: (() => Promise<void>) | null) {
  restartHandler = handler;
}

export function requestUpdateRestart() {
  if (restartHandler) void restartHandler();
}

export function onManualUpdateCheckRequested(
  handler: (() => Promise<{ available: boolean; version?: string; message: string }>) | null
) {
  manualCheckHandler = handler;
}

export async function requestManualUpdateCheck(): Promise<{
  available: boolean;
  version?: string;
  message: string;
}> {
  if (manualCheckHandler) {
    return manualCheckHandler();
  }
  try {
    const res = await fetch(
      "https://api.github.com/repos/I-m-a-m-4/media-grabber/releases/latest",
      { headers: { Accept: "application/vnd.github+json" } }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const latestTag = String(data?.tag_name || "").replace(/^app-v|^v/, "");
    if (latestTag && compareSemver(APP_VERSION, latestTag) < 0) {
      return {
        available: true,
        version: latestTag,
        message: `v${latestTag} is available!`,
      };
    }
    return {
      available: false,
      version: APP_VERSION,
      message: `You're up to date (v${APP_VERSION}).`,
    };
  } catch {
    return {
      available: false,
      version: APP_VERSION,
      message: `Running v${APP_VERSION}. Check GitHub Releases or Microsoft Store for updates.`,
    };
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUpdateStatus(): UpdateSnapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => IDLE
  );
}

/**
 * Compare two semver strings (e.g. "0.3.1" vs "0.3.2").
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function compareSemver(a: string, b: string): number {
  const cleanA = (a || "0.0.0").replace(/^app-v|^v/i, "").split("-")[0];
  const cleanB = (b || "0.0.0").replace(/^app-v|^v/i, "").split("-")[0];
  const pa = cleanA.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = cleanB.split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}


import { initializeApp, getApps, getApp } from "firebase/app";
import { 
  getAuth, 
  signInAnonymously, 
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  User 
} from "firebase/auth";
import { 
  getFirestore, 
  doc, 
  setDoc, 
  getDoc, 
  collection, 
  addDoc, 
  getDocs, 
  query, 
  orderBy, 
  limit, 
  serverTimestamp,
  increment,
  arrayUnion
} from "firebase/firestore";
import { getAnalytics, isSupported } from "firebase/analytics";
import pkg from "../../package.json";

const CURRENT_APP_VERSION: string = pkg.version || "0.3.1";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyA_DIpDOkIEWiKVzyO6kE8xugkb_H_RDV4",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "media-grabber-downloader.firebaseapp.com",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "media-grabber-downloader",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "media-grabber-downloader.firebasestorage.app",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "701651538888",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:701651538888:web:2a131ee099c1bf73d126fd",
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID || "G-PWC8J021YM"
};

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

if (typeof window !== "undefined") {
  isSupported().then((supported) => {
    if (supported) {
      getAnalytics(app);
    }
  }).catch(() => {});
}

export { app, auth, db };

export interface UserProfile {
  uid: string;
  isAnonymous: boolean;
  firstSeenAt: any;
  lastSeenAt: any;
  lastActiveAt?: any;
  lastActiveMs?: number;
  platform?: string;
  appVersion?: string;
  installChannel?: string;
  userAgent?: string;
  os?: string;
  timezone?: string;
  locale?: string;
  country?: string;
  countryCode?: string;
  referrer?: string;
  visitCount?: number;
  activeDates?: string[];
  totalDownloads?: number;
  totalImageExports?: number;
  totalVideoExports?: number;
  totalAudioExports?: number;
  totalZipExports?: number;
  supportClicks?: number;
}

export interface PaymentRecord {
  id?: string;
  uid: string;
  email?: string;
  name?: string;
  amount: number;
  currency: string;
  status: string;
  tx_ref: string;
  transaction_id?: string | number;
  createdAt: any;
}

export interface DownloadActivity {
  id?: string;
  uid: string;
  title: string;
  url: string;
  domain?: string;
  assetType: "video" | "audio" | "image" | "zip";
  format?: string;
  resolution?: string;
  platform?: string;
  createdAt: any;
}

/**
 * Ensures user is authenticated anonymously and records their session in Firestore
 */
export async function initAnonymousUser(): Promise<User | null> {
  if (typeof window === "undefined") return null;

  try {
    return new Promise((resolve) => {
      const unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (user) {
          await syncUserProfile(user);
          resolve(user);
        } else {
          try {
            const credential = await signInAnonymously(auth);
            await syncUserProfile(credential.user);
            resolve(credential.user);
          } catch (err) {
            console.error("Anonymous auth failed:", err);
            resolve(null);
          }
        }
        unsubscribe();
      });
    });
  } catch (err) {
    console.error("Firebase init error:", err);
    return null;
  }
}

const TIMEZONE_COUNTRY_MAP: Record<string, { name: string; code: string }> = {
  "Africa/Lagos": { name: "Nigeria", code: "NG" },
  "Africa/Accra": { name: "Ghana", code: "GH" },
  "Africa/Nairobi": { name: "Kenya", code: "KE" },
  "Africa/Johannesburg": { name: "South Africa", code: "ZA" },
  "Africa/Cairo": { name: "Egypt", code: "EG" },
  "Africa/Casablanca": { name: "Morocco", code: "MA" },
  "Africa/Algiers": { name: "Algeria", code: "DZ" },
  "Africa/Tunis": { name: "Tunisia", code: "TN" },
  "Africa/Addis_Ababa": { name: "Ethiopia", code: "ET" },
  "Africa/Kampala": { name: "Uganda", code: "UG" },
  "Africa/Dar_es_Salaam": { name: "Tanzania", code: "TZ" },
  "America/New_York": { name: "United States", code: "US" },
  "America/Chicago": { name: "United States", code: "US" },
  "America/Denver": { name: "United States", code: "US" },
  "America/Los_Angeles": { name: "United States", code: "US" },
  "America/Phoenix": { name: "United States", code: "US" },
  "America/Anchorage": { name: "United States", code: "US" },
  "Pacific/Honolulu": { name: "United States", code: "US" },
  "America/Detroit": { name: "United States", code: "US" },
  "America/Indiana/Indianapolis": { name: "United States", code: "US" },
  "America/Toronto": { name: "Canada", code: "CA" },
  "America/Vancouver": { name: "Canada", code: "CA" },
  "America/Edmonton": { name: "Canada", code: "CA" },
  "America/Winnipeg": { name: "Canada", code: "CA" },
  "America/Halifax": { name: "Canada", code: "CA" },
  "America/Mexico_City": { name: "Mexico", code: "MX" },
  "America/Sao_Paulo": { name: "Brazil", code: "BR" },
  "America/Fortaleza": { name: "Brazil", code: "BR" },
  "America/Argentina/Buenos_Aires": { name: "Argentina", code: "AR" },
  "America/Buenos_Aires": { name: "Argentina", code: "AR" },
  "America/Bogota": { name: "Colombia", code: "CO" },
  "America/Lima": { name: "Peru", code: "PE" },
  "America/Santiago": { name: "Chile", code: "CL" },
  "Europe/London": { name: "United Kingdom", code: "GB" },
  "Europe/Dublin": { name: "Ireland", code: "IE" },
  "Europe/Paris": { name: "France", code: "FR" },
  "Europe/Berlin": { name: "Germany", code: "DE" },
  "Europe/Madrid": { name: "Spain", code: "ES" },
  "Europe/Rome": { name: "Italy", code: "IT" },
  "Europe/Amsterdam": { name: "Netherlands", code: "NL" },
  "Europe/Brussels": { name: "Belgium", code: "BE" },
  "Europe/Zurich": { name: "Switzerland", code: "CH" },
  "Europe/Vienna": { name: "Austria", code: "AT" },
  "Europe/Stockholm": { name: "Sweden", code: "SE" },
  "Europe/Oslo": { name: "Norway", code: "NO" },
  "Europe/Copenhagen": { name: "Denmark", code: "DK" },
  "Europe/Helsinki": { name: "Finland", code: "FI" },
  "Europe/Warsaw": { name: "Poland", code: "PL" },
  "Europe/Prague": { name: "Czechia", code: "CZ" },
  "Europe/Lisbon": { name: "Portugal", code: "PT" },
  "Europe/Athens": { name: "Greece", code: "GR" },
  "Europe/Bucharest": { name: "Romania", code: "RO" },
  "Europe/Budapest": { name: "Hungary", code: "HU" },
  "Europe/Kyiv": { name: "Ukraine", code: "UA" },
  "Europe/Kiev": { name: "Ukraine", code: "UA" },
  "Europe/Moscow": { name: "Russia", code: "RU" },
  "Europe/Istanbul": { name: "Turkey", code: "TR" },
  "Asia/Istanbul": { name: "Turkey", code: "TR" },
  "Asia/Dubai": { name: "United Arab Emirates", code: "AE" },
  "Asia/Riyadh": { name: "Saudi Arabia", code: "SA" },
  "Asia/Qatar": { name: "Qatar", code: "QA" },
  "Asia/Kuwait": { name: "Kuwait", code: "KW" },
  "Asia/Jerusalem": { name: "Israel", code: "IL" },
  "Asia/Tehran": { name: "Iran", code: "IR" },
  "Asia/Karachi": { name: "Pakistan", code: "PK" },
  "Asia/Kolkata": { name: "India", code: "IN" },
  "Asia/Calcutta": { name: "India", code: "IN" },
  "Asia/Dhaka": { name: "Bangladesh", code: "BD" },
  "Asia/Colombo": { name: "Sri Lanka", code: "LK" },
  "Asia/Kathmandu": { name: "Nepal", code: "NP" },
  "Asia/Bangkok": { name: "Thailand", code: "TH" },
  "Asia/Ho_Chi_Minh": { name: "Vietnam", code: "VN" },
  "Asia/Saigon": { name: "Vietnam", code: "VN" },
  "Asia/Jakarta": { name: "Indonesia", code: "ID" },
  "Asia/Makassar": { name: "Indonesia", code: "ID" },
  "Asia/Kuala_Lumpur": { name: "Malaysia", code: "MY" },
  "Asia/Singapore": { name: "Singapore", code: "SG" },
  "Asia/Manila": { name: "Philippines", code: "PH" },
  "Asia/Hong_Kong": { name: "Hong Kong", code: "HK" },
  "Asia/Taipei": { name: "Taiwan", code: "TW" },
  "Asia/Shanghai": { name: "China", code: "CN" },
  "Asia/Seoul": { name: "South Korea", code: "KR" },
  "Asia/Tokyo": { name: "Japan", code: "JP" },
  "Australia/Sydney": { name: "Australia", code: "AU" },
  "Australia/Melbourne": { name: "Australia", code: "AU" },
  "Australia/Brisbane": { name: "Australia", code: "AU" },
  "Australia/Perth": { name: "Australia", code: "AU" },
  "Pacific/Auckland": { name: "New Zealand", code: "NZ" },
};

const REGION_DISPLAY_NAMES =
  typeof Intl !== "undefined" && (Intl as any).DisplayNames
    ? new (Intl as any).DisplayNames(["en"], { type: "region" })
    : null;

export function countryCodeToFlag(code?: string): string {
  if (!code || code.length !== 2) return "🌍";
  const upper = code.toUpperCase();
  return String.fromCodePoint(
    127397 + upper.charCodeAt(0),
    127397 + upper.charCodeAt(1)
  );
}

export function parseOsFromUA(ua?: string): string {
  if (!ua) return "Unknown";
  const lower = ua.toLowerCase();
  if (lower.includes("android")) return "Android";
  if (lower.includes("iphone") || lower.includes("ipad") || lower.includes("ipod")) return "iOS";
  if (lower.includes("windows")) return "Windows";
  if (lower.includes("mac os") || lower.includes("macintosh")) return "macOS";
  if (lower.includes("linux") || lower.includes("x11")) return "Linux";
  return "Other";
}

function resolveClientGeo(): {
  timezone: string;
  locale: string;
  country: string;
  countryCode: string;
} {
  let timezone = "";
  let locale = "";
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {}
  try {
    locale = typeof navigator !== "undefined" ? navigator.language || "" : "";
  } catch {}

  if (timezone && TIMEZONE_COUNTRY_MAP[timezone]) {
    const match = TIMEZONE_COUNTRY_MAP[timezone];
    return { timezone, locale, country: match.name, countryCode: match.code };
  }

  // Fallback to region subtag in locale (e.g., en-NG, pt-BR, tr-TR)
  const regionMatch = locale.match(/[-_]([A-Za-z]{2})$/);
  if (regionMatch?.[1]) {
    const code = regionMatch[1].toUpperCase();
    let name = code;
    try {
      if (REGION_DISPLAY_NAMES) {
        name = REGION_DISPLAY_NAMES.of(code) || code;
      }
    } catch {}
    return { timezone, locale, country: name, countryCode: code };
  }

  // Infer broad region from timezone prefix if unmapped
  if (timezone.startsWith("America/")) return { timezone, locale, country: "Americas (Other)", countryCode: "" };
  if (timezone.startsWith("Europe/")) return { timezone, locale, country: "Europe (Other)", countryCode: "" };
  if (timezone.startsWith("Africa/")) return { timezone, locale, country: "Africa (Other)", countryCode: "" };
  if (timezone.startsWith("Asia/")) return { timezone, locale, country: "Asia (Other)", countryCode: "" };

  return { timezone, locale, country: "", countryCode: "" };
}

async function detectInstallChannel(): Promise<{ platform: string; installChannel: string }> {
  if (typeof window === "undefined") {
    return { platform: "Web Browser", installChannel: "Web" };
  }
  const w = window as any;
  const isTauri = Boolean(
    w.__TAURI_INTERNALS__ ||
      w.__TAURI__ ||
      w.location?.origin?.startsWith("tauri://") ||
      w.location?.hostname === "tauri.localhost"
  );
  if (!isTauri) {
    return { platform: "Web Browser", installChannel: "Web" };
  }
  try {
    const { resourceDir } = await import("@tauri-apps/api/path");
    const res = await resourceDir();
    if (res && /windowsapps/i.test(res)) {
      return { platform: "Tauri Desktop", installChannel: "Microsoft Store" };
    }
  } catch {}
  return { platform: "Tauri Desktop", installChannel: "Desktop Direct" };
}

/**
 * Sync user profile to Firestore with visit counting, app version, geo/OS & retention dates
 */
export async function syncUserProfile(user: User) {
  if (!db) return;
  try {
    const userRef = doc(db, "users", user.uid);
    const { platform, installChannel } = await detectInstallChannel();
    const userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "Unknown";
    const os = parseOsFromUA(userAgent);
    const geo = resolveClientGeo();
    const todayStr = new Date().toISOString().slice(0, 10);

    let referrer = "";
    try {
      if (typeof document !== "undefined" && document.referrer) {
        const refHost = new URL(document.referrer).hostname;
        if (refHost && !refHost.includes("localhost") && !refHost.includes("usemediagrabber")) {
          referrer = refHost;
        }
      }
    } catch {}

    const hasSyncedSession = typeof sessionStorage !== "undefined" && sessionStorage.getItem("mg_session_synced");

    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          isAnonymous: user.isAnonymous,
          firstSeenAt: serverTimestamp(),
          lastSeenAt: serverTimestamp(),
          platform,
          appVersion: CURRENT_APP_VERSION,
          installChannel,
          userAgent,
          os,
          ...(geo.timezone ? { timezone: geo.timezone } : {}),
          ...(geo.locale ? { locale: geo.locale } : {}),
          ...(geo.country ? { country: geo.country } : {}),
          ...(geo.countryCode ? { countryCode: geo.countryCode } : {}),
          ...(referrer ? { referrer } : {}),
          visitCount: 1,
          activeDates: [todayStr],
          totalDownloads: 0,
          totalImageExports: 0,
          totalVideoExports: 0,
          totalAudioExports: 0,
          totalZipExports: 0,
        });
        if (typeof sessionStorage !== "undefined") {
          sessionStorage.setItem("mg_session_synced", "true");
        }
      } else {
        const updateData: any = {
          lastSeenAt: serverTimestamp(),
          platform,
          appVersion: CURRENT_APP_VERSION,
          installChannel,
          userAgent,
          os,
          ...(geo.timezone ? { timezone: geo.timezone } : {}),
          ...(geo.locale ? { locale: geo.locale } : {}),
          ...(geo.country ? { country: geo.country } : {}),
          ...(geo.countryCode ? { countryCode: geo.countryCode } : {}),
        };
        if (!hasSyncedSession) {
          updateData.visitCount = increment(1);
          updateData.activeDates = arrayUnion(todayStr);
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.setItem("mg_session_synced", "true");
          }
        }
        await setDoc(userRef, updateData, { merge: true });
      }
    } catch (innerErr: any) {
      if (innerErr?.code === "permission-denied") {
        return;
      }
      console.warn("User profile sync skipped:", innerErr?.message || innerErr);
    }
  } catch (err) {
    // Silent catch fallback
  }
}

/**
 * Record media download/export activity to Firestore
 */
export async function recordDownloadActivity(activity: {
  title?: string;
  mediaTitle?: string;
  url?: string;
  mediaUrl?: string;
  domain?: string;
  sourceDomain?: string;
  assetType: "video" | "audio" | "image" | "zip";
  format?: string;
  resolution?: string;
  isDesktop?: boolean;
}) {
  if (!db) return;
  try {
    const user = auth.currentUser;
    const uid = user?.uid || "anonymous_client";
    const platform =
      activity.isDesktop !== undefined
        ? (activity.isDesktop ? "Tauri Desktop" : "Web Browser")
        : typeof window !== "undefined" && (window as any).__TAURI__
        ? "Tauri Desktop"
        : "Web Browser";

    const title = activity.title || activity.mediaTitle || "Untitled Media";
    const url = activity.url || activity.mediaUrl || "";
    const domain = activity.domain || activity.sourceDomain || "web";

    // 1. Add to downloads activity log collection
    const downloadsRef = collection(db, "downloads");
    await addDoc(downloadsRef, {
      uid,
      title,
      url,
      domain,
      assetType: activity.assetType,
      format: activity.format || "",
      resolution: activity.resolution || "",
      platform,
      createdAt: serverTimestamp(),
    });

    // 2. Increment user profile stats if user is known
    if (user?.uid) {
      const userRef = doc(db, "users", user.uid);
      const isImg = activity.assetType === "image";
      const isVid = activity.assetType === "video";
      const isAud = activity.assetType === "audio";
      const isZip = activity.assetType === "zip";

      await setDoc(userRef, {
        totalDownloads: increment(1),
        ...(isImg ? { totalImageExports: increment(1) } : {}),
        ...(isVid ? { totalVideoExports: increment(1) } : {}),
        ...(isAud ? { totalAudioExports: increment(1) } : {}),
        ...(isZip ? { totalZipExports: increment(1) } : {}),
        lastSeenAt: serverTimestamp(),
      }, { merge: true });
    }

    // 3. Increment platform-wide aggregate in analytics/summary
    const summaryRef = doc(db, "analytics", "summary");
    const isImg = activity.assetType === "image";
    const isVid = activity.assetType === "video";
    const isAud = activity.assetType === "audio";
    const isZip = activity.assetType === "zip";

    await setDoc(summaryRef, {
      totalExports: increment(1),
      ...(isImg ? { totalImageExports: increment(1) } : {}),
      ...(isVid ? { totalVideoExports: increment(1) } : {}),
      ...(isAud ? { totalAudioExports: increment(1) } : {}),
      ...(isZip ? { totalZipExports: increment(1) } : {}),
      lastUpdated: serverTimestamp(),
    }, { merge: true });
  } catch (err: any) {
    console.warn("Failed to record download activity:", err?.message || err);
  }
}

/**
 * Record payment transaction to Firestore
 */
export async function recordPaymentTransaction(paymentData: Omit<PaymentRecord, "createdAt">) {
  if (!db) return;
  try {
    const paymentsRef = collection(db, "payments");
    await addDoc(paymentsRef, {
      ...paymentData,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.error("Failed to record payment in Firestore:", err);
  }
}

/**
 * Record when a user clicks the "Support" button / opens support modal
 */
export async function recordSupportClick() {
  if (!db || typeof window === "undefined") return;
  try {
    const user = auth.currentUser;
    const uid = user?.uid || "anonymous_client";

    // 1. Increment global count in analytics/summary
    const summaryRef = doc(db, "analytics", "summary");
    await setDoc(summaryRef, {
      totalSupportClicks: increment(1),
      lastSupportClickAt: serverTimestamp(),
    }, { merge: true });

    // 2. Increment user profile stat if user exists
    if (user?.uid) {
      const userRef = doc(db, "users", user.uid);
      await setDoc(userRef, {
        supportClicks: increment(1),
        lastActiveAt: serverTimestamp(),
      }, { merge: true });
    }

    // 3. Log event into support_clicks collection
    const clickLogsRef = collection(db, "support_clicks");
    await addDoc(clickLogsRef, {
      uid,
      platform: typeof window !== "undefined" && (window as any).__TAURI__ ? "Tauri Desktop" : "Web Browser",
      createdAt: serverTimestamp(),
    });
  } catch (err: any) {
    console.warn("Failed to record support click:", err?.message || err);
  }
}

let lastHeartbeatSent = 0;

/**
 * Record a lightweight presence heartbeat for the user in Firestore.
 * Throttled to at most once every 40 seconds to optimize Firestore quota.
 */
export async function recordHeartbeat(uid?: string) {
  if (!db || typeof window === "undefined") return;
  const targetUid = uid || auth.currentUser?.uid;
  if (!targetUid) return;

  const now = Date.now();
  if (now - lastHeartbeatSent < 40000) {
    return;
  }
  lastHeartbeatSent = now;

  try {
    const userRef = doc(db, "users", targetUid);
    await setDoc(
      userRef,
      {
        lastActiveAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
        appVersion: CURRENT_APP_VERSION,
      },
      { merge: true }
    );
  } catch (err) {
    // Fail silently so as not to interrupt user experience
  }
}

export interface HourlyTrafficItem {
  hour: number;
  label: string;
  userCount: number;
  desktopCount: number;
  webCount: number;
}

export interface DailyGrowthItem {
  date: string;
  label: string;
  dayOfWeek: number; // 0=Sun..6=Sat
  newUsers: number;
  newDesktop: number;
  newWeb: number;
  totalUsers: number;
  totalDesktop: number;
  totalWeb: number;
  activeUsers: number;
  activeDesktop: number;
  activeWeb: number;
  returningActive: number;
  exports: number;
  exportsDesktop: number;
  exportsWeb: number;
  rolling7dAvg: number;
}

export interface DayOfWeekStat {
  day: string;
  avgNew: number;
  totalNew: number;
}

export interface GrowthSummary {
  newToday: number;
  newYesterday: number;
  newLast7d: number;
  newPrev7d: number;
  wowGrowthPct: number;
  newLast30d: number;
  newPrev30d: number;
  momGrowthPct: number;
  avgNewPerDay: number;
  projected30dUsers: number;
  nextMilestone: { target: number; etaDays: number | null; pct: number };
  dayOfWeekStats: DayOfWeekStat[];
  peakNewDay: { date: string; label: string; count: number };
}

export interface CountryStat {
  country: string;
  flag: string;
  count: number;
  pct: number;
}

export interface OsStat {
  os: string;
  count: number;
  pct: number;
}

export interface DomainStat {
  domain: string;
  count: number;
  pct: number;
  videos: number;
  images: number;
  audio: number;
  zips: number;
}

/**
 * Fetch comprehensive metrics for Admin Dashboard
 */
export async function fetchAdminMetrics() {
  const emptyResult = {
    totalUsers: 0,
    activeNow: 0, // <= 2 min
    active5m: 0,  // <= 5 min
    active15m: 0, // <= 15 min
    active1h: 0,  // <= 1 hour
    active24h: 0, // <= 24 hours
    hourlyTraffic: [] as HourlyTrafficItem[],
    dailyGrowth: [] as DailyGrowthItem[],
    growthSummary: {
      newToday: 0,
      newYesterday: 0,
      newLast7d: 0,
      newPrev7d: 0,
      wowGrowthPct: 0,
      newLast30d: 0,
      newPrev30d: 0,
      momGrowthPct: 0,
      avgNewPerDay: 0,
      projected30dUsers: 0,
      nextMilestone: { target: 100, etaDays: null, pct: 0 },
      dayOfWeekStats: [],
      peakNewDay: { date: "", label: "N/A", count: 0 },
    } as GrowthSummary,
    countries: [] as CountryStat[],
    knownCountryUsers: 0,
    osBreakdown: [] as OsStat[],
    topDomains: [] as DomainStat[],
    dau: 0,
    wau: 0,
    mau: 0,
    returningUsers: 0,
    retentionRate: 0,
    avgVisitsPerUser: 1,
    totalExports: 0,
    totalImageExports: 0,
    totalVideoExports: 0,
    totalAudioExports: 0,
    totalZipExports: 0,
    totalPayments: 0,
    totalRevenue: 0,
    totalSupportClicks: 0,
    desktopUsersCount: 0,
    webUsersCount: 0,
    users: [] as UserProfile[],
    payments: [] as PaymentRecord[],
    recentDownloads: [] as DownloadActivity[],
    cohorts: { singleVisit: 0, returning2to5: 0, powerUsers6plus: 0 },
  };

  if (!db) return emptyResult;

  try {
    const [usersSnap, paymentsSnap, downloadsSnap, summarySnap] = await Promise.all([
      getDocs(collection(db, "users")),
      getDocs(query(collection(db, "payments"), orderBy("createdAt", "desc"), limit(50))),
      getDocs(query(collection(db, "downloads"), orderBy("createdAt", "desc"), limit(100))).catch(() => null),
      getDoc(doc(db, "analytics", "summary")).catch(() => null),
    ]);

    const users: UserProfile[] = [];
    usersSnap.forEach((doc) => {
      users.push(doc.data() as UserProfile);
    });

    const payments: PaymentRecord[] = [];
    let totalRevenue = 0;
    paymentsSnap.forEach((doc) => {
      const data = doc.data() as PaymentRecord;
      payments.push({ id: doc.id, ...data });
      if (data.status === "successful" || data.status === "completed") {
        totalRevenue += Number(data.amount) || 0;
      }
    });

    const recentDownloads: DownloadActivity[] = [];
    let imageExportsCount = 0;
    let videoExportsCount = 0;
    let audioExportsCount = 0;
    let zipExportsCount = 0;

    if (downloadsSnap) {
      downloadsSnap.forEach((d) => {
        const item = { id: d.id, ...d.data() } as DownloadActivity;
        recentDownloads.push(item);
        if (item.assetType === "image") imageExportsCount++;
        else if (item.assetType === "video") videoExportsCount++;
        else if (item.assetType === "audio") audioExportsCount++;
        else if (item.assetType === "zip") zipExportsCount++;
      });
    }

    let totalExports = recentDownloads.length;
    let totalSupportClicks = 0;
    if (summarySnap && summarySnap.exists()) {
      const sumData = summarySnap.data();
      totalExports = Math.max(totalExports, sumData.totalExports || 0);
      imageExportsCount = Math.max(imageExportsCount, sumData.totalImageExports || 0);
      videoExportsCount = Math.max(videoExportsCount, sumData.totalVideoExports || 0);
      audioExportsCount = Math.max(audioExportsCount, sumData.totalAudioExports || 0);
      zipExportsCount = Math.max(zipExportsCount, sumData.totalZipExports || 0);
      totalSupportClicks = Number(sumData.totalSupportClicks) || 0;
    }

    // Also accumulate from users list
    let userClicksAccum = 0;
    users.forEach((u) => {
      userClicksAccum += Number(u.supportClicks) || 0;
    });
    totalSupportClicks = Math.max(totalSupportClicks, userClicksAccum);

    // Calculate Active Users (Realtime Presence, Hourly Distribution, DAU, WAU, MAU)
    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    let activeNow = 0;
    let active5m = 0;
    let active15m = 0;
    let active1h = 0;
    let active24h = 0;
    let dau = 0;
    let wau = 0;
    let mau = 0;
    let returningUsers = 0;
    let totalVisitsAccum = 0;
    let desktopCount = 0;
    let webCount = 0;
    let singleVisit = 0;
    let returning2to5 = 0;
    let powerUsers6plus = 0;

    // Initialize 24-hour traffic buckets
    const hourlyTraffic: HourlyTrafficItem[] = Array.from({ length: 24 }, (_, i) => ({
      hour: i,
      label: `${i.toString().padStart(2, "0")}:00`,
      userCount: 0,
      desktopCount: 0,
      webCount: 0,
    }));

    users.forEach((u) => {
      const visits = Number(u.visitCount) || 1;
      totalVisitsAccum += visits;

      if (visits === 1) singleVisit++;
      else if (visits <= 5) {
        returning2to5++;
        returningUsers++;
      } else {
        powerUsers6plus++;
        returningUsers++;
      }

      const isDesktop = u.platform?.toLowerCase().includes("tauri") || u.platform?.toLowerCase().includes("desktop");
      if (isDesktop) {
        desktopCount++;
      } else {
        webCount++;
      }

      // Check last active / last seen timestamp
      let lastActiveMs = 0;
      const rawActive = u.lastActiveAt || u.lastSeenAt;
      if (rawActive?.toDate) lastActiveMs = rawActive.toDate().getTime();
      else if (rawActive?.seconds) lastActiveMs = rawActive.seconds * 1000;
      else if (rawActive) lastActiveMs = new Date(rawActive).getTime();

      u.lastActiveMs = lastActiveMs;

      if (lastActiveMs > 0) {
        const diff = nowMs - lastActiveMs;
        if (diff <= 2 * 60 * 1000) activeNow++;
        if (diff <= 5 * 60 * 1000) active5m++;
        if (diff <= 15 * 60 * 1000) active15m++;
        if (diff <= 60 * 60 * 1000) active1h++;

        if (diff <= dayMs) {
          active24h++;
          dau++;
          // Slot into hour bucket (local hour of the event)
          const activeDate = new Date(lastActiveMs);
          const hour = activeDate.getHours();
          if (hour >= 0 && hour < 24) {
            hourlyTraffic[hour].userCount++;
            if (isDesktop) hourlyTraffic[hour].desktopCount++;
            else hourlyTraffic[hour].webCount++;
          }
        }
        if (diff <= 7 * dayMs) wau++;
        if (diff <= 30 * dayMs) mau++;
      }
    });

    // Sort users by most recently active first
    users.sort((a, b) => (b.lastActiveMs || 0) - (a.lastActiveMs || 0));

    const totalUsers = users.length;
    const retentionRate = totalUsers > 0 ? (returningUsers / totalUsers) * 100 : 0;
    const avgVisitsPerUser = totalUsers > 0 ? (totalVisitsAccum / totalUsers) : 1;

    // Helper to extract YYYY-MM-DD from Firestore Timestamp / Date / string
    const toDateKey = (ts: any): string | null => {
      try {
        if (!ts) return null;
        const d = ts.toDate ? ts.toDate() : ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
        if (Number.isNaN(d.getTime())) return null;
        return d.toISOString().slice(0, 10);
      } catch {
        return null;
      }
    };

    // Build daily growth series (90D+ up to earliest user, capped at 180 days) with Desktop/Web splits
    let earliestUserMs = nowMs - 89 * dayMs;
    users.forEach((u) => {
      const fKey = toDateKey(u.firstSeenAt);
      if (fKey) {
        const ms = Date.parse(fKey + "T00:00:00Z");
        if (!Number.isNaN(ms) && ms < earliestUserMs) earliestUserMs = ms;
      }
    });
    const spanDays = Math.min(180, Math.max(90, Math.ceil((nowMs - earliestUserMs) / dayMs) + 1));

    type DayBucket = {
      newUsers: number;
      newDesktop: number;
      newWeb: number;
      activeUsers: number;
      activeDesktop: number;
      activeWeb: number;
      returningActive: number;
      exports: number;
      exportsDesktop: number;
      exportsWeb: number;
    };

    const dayMap = new Map<string, DayBucket>();
    const dayKeys: string[] = [];
    for (let i = spanDays - 1; i >= 0; i--) {
      const d = new Date(nowMs - i * dayMs);
      const key = d.toISOString().slice(0, 10);
      dayKeys.push(key);
      dayMap.set(key, {
        newUsers: 0,
        newDesktop: 0,
        newWeb: 0,
        activeUsers: 0,
        activeDesktop: 0,
        activeWeb: 0,
        returningActive: 0,
        exports: 0,
        exportsDesktop: 0,
        exportsWeb: 0,
      });
    }
    const windowStartKey = dayKeys[0];
    let usersBeforeWindow = 0;
    let desktopBeforeWindow = 0;
    let webBeforeWindow = 0;

    // Country & OS tallies
    const countryMap = new Map<string, { country: string; flag: string; count: number }>();
    let knownCountryUsers = 0;
    const osMap = new Map<string, number>();

    users.forEach((u) => {
      const isDesktop =
        u.platform === "Tauri Desktop" ||
        (u.userAgent && String(u.userAgent).toLowerCase().includes("tauri"));
      const firstKey = toDateKey(u.firstSeenAt);
      if (firstKey) {
        if (firstKey < windowStartKey) {
          usersBeforeWindow++;
          if (isDesktop) desktopBeforeWindow++;
          else webBeforeWindow++;
        } else if (dayMap.has(firstKey)) {
          const b = dayMap.get(firstKey)!;
          b.newUsers++;
          if (isDesktop) b.newDesktop++;
          else b.newWeb++;
        }
      } else {
        usersBeforeWindow++;
        if (isDesktop) desktopBeforeWindow++;
        else webBeforeWindow++;
      }

      const activeSet = new Set<string>(Array.isArray(u.activeDates) ? u.activeDates : []);
      const lastKey = toDateKey(u.lastActiveAt || u.lastSeenAt);
      if (lastKey) activeSet.add(lastKey);
      if (firstKey) activeSet.add(firstKey);
      activeSet.forEach((dk) => {
        if (dayMap.has(dk)) {
          const b = dayMap.get(dk)!;
          b.activeUsers++;
          if (isDesktop) b.activeDesktop++;
          else b.activeWeb++;
          if (firstKey && dk > firstKey) {
            b.returningActive++;
          }
        }
      });

      // Country / Region
      let cName = u.country || "";
      let cCode = u.countryCode || "";
      if (!cName && u.timezone && TIMEZONE_COUNTRY_MAP[u.timezone]) {
        cName = TIMEZONE_COUNTRY_MAP[u.timezone].name;
        cCode = TIMEZONE_COUNTRY_MAP[u.timezone].code;
      }
      if (cName) {
        knownCountryUsers++;
        const flag = countryCodeToFlag(cCode);
        const existing = countryMap.get(cName);
        if (existing) existing.count++;
        else countryMap.set(cName, { country: cName, flag, count: 1 });
      }

      // OS
      const osName = u.os || parseOsFromUA(u.userAgent);
      osMap.set(osName, (osMap.get(osName) || 0) + 1);
    });

    // Top domains & daily export counts from recentDownloads
    const domainMap = new Map<string, { domain: string; count: number; videos: number; images: number; audio: number; zips: number }>();
    recentDownloads.forEach((d) => {
      const dlKey = toDateKey(d.createdAt);
      const isDeskDl = d.platform === "Tauri Desktop";
      if (dlKey && dayMap.has(dlKey)) {
        const b = dayMap.get(dlKey)!;
        b.exports++;
        if (isDeskDl) b.exportsDesktop++;
        else b.exportsWeb++;
      }
      const rawDom = (d.domain || "web").toLowerCase().replace(/^www\./, "").trim() || "web";
      const entry = domainMap.get(rawDom) || { domain: rawDom, count: 0, videos: 0, images: 0, audio: 0, zips: 0 };
      entry.count++;
      if (d.assetType === "video") entry.videos++;
      else if (d.assetType === "image") entry.images++;
      else if (d.assetType === "audio") entry.audio++;
      else if (d.assetType === "zip") entry.zips++;
      domainMap.set(rawDom, entry);
    });

    let runningTotal = usersBeforeWindow;
    let runningDesktop = desktopBeforeWindow;
    let runningWeb = webBeforeWindow;
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const dailyRaw = dayKeys.map((key) => {
      const bucket = dayMap.get(key)!;
      runningTotal += bucket.newUsers;
      runningDesktop += bucket.newDesktop;
      runningWeb += bucket.newWeb;
      const [yy, mm, dd] = key.split("-");
      const label = `${monthNames[Math.max(0, Number(mm) - 1)]} ${Number(dd)}`;
      const dayOfWeek = new Date(Date.UTC(Number(yy), Number(mm) - 1, Number(dd))).getUTCDay();
      return {
        date: key,
        label,
        dayOfWeek,
        newUsers: bucket.newUsers,
        newDesktop: bucket.newDesktop,
        newWeb: bucket.newWeb,
        totalUsers: runningTotal,
        totalDesktop: runningDesktop,
        totalWeb: runningWeb,
        activeUsers: bucket.activeUsers,
        activeDesktop: bucket.activeDesktop,
        activeWeb: bucket.activeWeb,
        returningActive: bucket.returningActive,
        exports: bucket.exports,
        exportsDesktop: bucket.exportsDesktop,
        exportsWeb: bucket.exportsWeb,
        rolling7dAvg: 0,
      };
    });

    // Compute 7-day rolling average for smooth trendline
    const dailyGrowth: DailyGrowthItem[] = dailyRaw.map((item, idx) => {
      const start = Math.max(0, idx - 6);
      let sum = 0;
      for (let j = start; j <= idx; j++) sum += dailyRaw[j].newUsers;
      const count = idx - start + 1;
      return {
        ...item,
        rolling7dAvg: Math.round((sum / count) * 10) / 10,
      };
    });

    const newToday = dailyGrowth[dailyGrowth.length - 1]?.newUsers || 0;
    const newYesterday = dailyGrowth[dailyGrowth.length - 2]?.newUsers || 0;
    const newLast7d = dailyGrowth.slice(-7).reduce((s, d) => s + d.newUsers, 0);
    const newPrev7d = dailyGrowth.slice(-14, -7).reduce((s, d) => s + d.newUsers, 0);
    const wowGrowthPct =
      newPrev7d > 0 ? ((newLast7d - newPrev7d) / newPrev7d) * 100 : newLast7d > 0 ? 100 : 0;
    const newLast30d = dailyGrowth.slice(-30).reduce((s, d) => s + d.newUsers, 0);
    const newPrev30d = dailyGrowth.slice(-60, -30).reduce((s, d) => s + d.newUsers, 0);
    const momGrowthPct =
      newPrev30d > 0 ? ((newLast30d - newPrev30d) / newPrev30d) * 100 : newLast30d > 0 ? 100 : 0;
    const avgNewPerDay = newLast7d / 7;
    const projected30dUsers = Math.round(totalUsers + avgNewPerDay * 30);

    // Next milestone calculation (500, 1000, 2500, 5000, 10000, ...)
    const milestones = [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
    const nextTarget = milestones.find((m) => m > totalUsers) || Math.ceil((totalUsers + 1) / 100000) * 100000;
    const remainingToMilestone = Math.max(0, nextTarget - totalUsers);
    const etaDays = avgNewPerDay > 0.1 ? Math.ceil(remainingToMilestone / avgNewPerDay) : null;
    const nextMilestone = {
      target: nextTarget,
      etaDays,
      pct: Math.min(100, Math.round((totalUsers / nextTarget) * 1000) / 10),
    };

    // Day-of-week average acquisition (last 30 days)
    const dowNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const dowSums = [0, 0, 0, 0, 0, 0, 0];
    const dowCounts = [0, 0, 0, 0, 0, 0, 0];
    dailyGrowth.slice(-30).forEach((d) => {
      dowSums[d.dayOfWeek] += d.newUsers;
      dowCounts[d.dayOfWeek] += 1;
    });
    const dayOfWeekStats: DayOfWeekStat[] = dowNames.map((day, i) => ({
      day,
      totalNew: dowSums[i],
      avgNew: dowCounts[i] > 0 ? Math.round((dowSums[i] / dowCounts[i]) * 10) / 10 : 0,
    }));

    const peakDayItem = dailyGrowth.reduce(
      (best, cur) => (cur.newUsers > best.newUsers ? cur : best),
      dailyGrowth[0] || { date: "", label: "N/A", newUsers: 0 }
    );

    const countries: CountryStat[] = Array.from(countryMap.values())
      .sort((a, b) => b.count - a.count)
      .map((c) => ({
        ...c,
        pct: knownCountryUsers > 0 ? Math.round((c.count / knownCountryUsers) * 1000) / 10 : 0,
      }));

    const osBreakdown: OsStat[] = Array.from(osMap.entries())
      .map(([os, count]) => ({
        os,
        count,
        pct: totalUsers > 0 ? Math.round((count / totalUsers) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const totalRecentDl = recentDownloads.length;
    const topDomains: DomainStat[] = Array.from(domainMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map((d) => ({
        ...d,
        pct: totalRecentDl > 0 ? Math.round((d.count / totalRecentDl) * 1000) / 10 : 0,
      }));

    return {
      totalUsers,
      activeNow: Math.max(activeNow, 0),
      active5m: Math.max(active5m, 0),
      active15m: Math.max(active15m, 0),
      active1h: Math.max(active1h, 0),
      active24h: Math.max(active24h, 0),
      hourlyTraffic,
      dailyGrowth,
      growthSummary: {
        newToday,
        newYesterday,
        newLast7d,
        newPrev7d,
        wowGrowthPct,
        newLast30d,
        newPrev30d,
        momGrowthPct,
        avgNewPerDay,
        projected30dUsers,
        nextMilestone,
        dayOfWeekStats,
        peakNewDay: {
          date: peakDayItem.date,
          label: peakDayItem.label,
          count: peakDayItem.newUsers,
        },
      },
      countries,
      knownCountryUsers,
      osBreakdown,
      topDomains,
      dau: Math.max(dau, totalUsers > 0 ? 1 : 0),
      wau: Math.max(wau, totalUsers > 0 ? 1 : 0),
      mau: Math.max(mau, totalUsers > 0 ? 1 : 0),
      returningUsers,
      retentionRate,
      avgVisitsPerUser,
      totalExports,
      totalImageExports: imageExportsCount,
      totalVideoExports: videoExportsCount,
      totalAudioExports: audioExportsCount,
      totalZipExports: zipExportsCount,
      totalPayments: payments.length,
      totalRevenue,
      totalSupportClicks,
      desktopUsersCount: desktopCount,
      webUsersCount: webCount,
      users,
      payments,
      recentDownloads,
      cohorts: { singleVisit, returning2to5, powerUsers6plus },
    };
  } catch (err: any) {
    console.error("Error fetching admin metrics:", err);
    return {
      ...emptyResult,
      error: err?.message || String(err),
    };
  }
}

/**
 * Google Auth for Admin Login
 */
export async function signInWithGoogle(): Promise<User | null> {
  try {
    const provider = new GoogleAuthProvider();
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (error) {
    console.error("Google Auth error:", error);
    throw error;
  }
}

// ============================================================================
// SPONSOR ADS & PROMO RAILS (TrustMRR-style Left/Right Side Cards + Analytics)
// Stored under `analytics/*` so it works immediately with existing Firestore rules
// and requires only 1 Firestore read per page load.
// ============================================================================

export type SponsorAdAnimation =
  | "none"
  | "shimmer"
  | "glow-pulse"
  | "float"
  | "attention-pop"
  | "tilt-shine";

export interface SponsorAd {
  id: string;
  name: string;
  tagline: string;
  url: string;
  logoUrl?: string;
  emoji?: string;
  badge?: string;
  animation?: SponsorAdAnimation;
  accentColor: string;
  side: "left" | "right";
  order: number;
  active: boolean;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface SponsorAdStats {
  impressions: number;
  clicks: number;
  hoverCount: number;
  totalHoverMs: number;
  totalViewMs: number;
  lastClickedAtMs?: number;
}

export interface AdClickEvent {
  id: string;
  adId: string;
  adName: string;
  side: "left" | "right";
  platform: string;
  hoverMs: number;
  viewMs: number;
  country?: string;
  ts: number;
}

export interface SponsorAdWithStats extends SponsorAd {
  stats: SponsorAdStats;
}

const EMPTY_AD_STATS: SponsorAdStats = {
  impressions: 0,
  clicks: 0,
  hoverCount: 0,
  totalHoverMs: 0,
  totalViewMs: 0,
};

/**
 * Fetch active sponsor ads for the homepage (single lightweight Firestore read).
 */
export async function fetchActiveSponsorAds(): Promise<SponsorAd[]> {
  if (!db) return [];
  try {
    const snap = await getDoc(doc(db, "analytics", "sponsor_ads"));
    if (!snap.exists()) return [];
    const rawAds = snap.data()?.ads;
    if (!Array.isArray(rawAds)) return [];
    return (rawAds as SponsorAd[])
      .filter((a) => a && a.active && a.name && a.url)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  } catch {
    return [];
  }
}

/**
 * Fetch all sponsor ads + per-ad analytics + recent click events for Admin Dashboard.
 */
export async function fetchAdminSponsorAds(): Promise<{
  ads: SponsorAdWithStats[];
  recentClicks: AdClickEvent[];
  totalSpots: number;
}> {
  if (!db) return { ads: [], recentClicks: [], totalSpots: 10 };
  try {
    const [adsSnap, statsSnap, clicksSnap] = await Promise.all([
      getDoc(doc(db, "analytics", "sponsor_ads")).catch(() => null),
      getDoc(doc(db, "analytics", "sponsor_ad_stats")).catch(() => null),
      getDoc(doc(db, "analytics", "sponsor_ad_clicks")).catch(() => null),
    ]);

    const rawAds: SponsorAd[] = Array.isArray(adsSnap?.data()?.ads) ? adsSnap!.data()!.ads : [];
    const totalSpots = Number(adsSnap?.data()?.totalSpots) || 10;
    const statsMap = (statsSnap?.exists() ? statsSnap.data() : {}) as Record<string, any>;

    const ads: SponsorAdWithStats[] = rawAds
      .map((ad) => {
        const s = statsMap[ad.id] || {};
        return {
          ...ad,
          stats: {
            impressions: Number(s.impressions) || 0,
            clicks: Number(s.clicks) || 0,
            hoverCount: Number(s.hoverCount) || 0,
            totalHoverMs: Number(s.totalHoverMs) || 0,
            totalViewMs: Number(s.totalViewMs) || 0,
            lastClickedAtMs: Number(s.lastClickedAtMs) || undefined,
          },
        };
      })
      .sort((a, b) => {
        if (a.side !== b.side) return a.side === "left" ? -1 : 1;
        return (a.order || 0) - (b.order || 0);
      });

    const rawClicks: AdClickEvent[] = Array.isArray(clicksSnap?.data()?.recent)
      ? clicksSnap!.data()!.recent
      : [];
    const recentClicks = [...rawClicks].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 100);

    return { ads, recentClicks, totalSpots };
  } catch (err) {
    console.warn("Failed to fetch admin sponsor ads:", err);
    return { ads: [], recentClicks: [], totalSpots: 10 };
  }
}

/**
 * Create or update a sponsor ad from the Admin Dashboard.
 */
export async function saveSponsorAd(adInput: Omit<SponsorAd, "id"> & { id?: string }): Promise<SponsorAd> {
  if (!db) throw new Error("Firestore not initialized");
  const ref = doc(db, "analytics", "sponsor_ads");
  const snap = await getDoc(ref).catch(() => null);
  const existing: SponsorAd[] = Array.isArray(snap?.data()?.ads) ? snap!.data()!.ads : [];

  const now = Date.now();
  const id = adInput.id || `ad_${now}_${Math.random().toString(36).slice(2, 6)}`;
  const prev = existing.find((a) => a.id === id);

  const cleanAd: SponsorAd = {
    id,
    name: adInput.name.trim(),
    tagline: adInput.tagline.trim(),
    url: adInput.url.trim(),
    logoUrl: adInput.logoUrl?.trim() || "",
    emoji: adInput.emoji?.trim() || "",
    badge: adInput.badge?.trim().slice(0, 14) || "",
    animation: adInput.animation || "none",
    accentColor: adInput.accentColor || "#10b981",
    side: adInput.side === "right" ? "right" : "left",
    order: Number(adInput.order) || 1,
    active: Boolean(adInput.active),
    createdAtMs: prev?.createdAtMs || now,
    updatedAtMs: now,
  };

  const nextAds = prev
    ? existing.map((a) => (a.id === id ? cleanAd : a))
    : [...existing, cleanAd];

  await setDoc(ref, { ads: nextAds, updatedAt: serverTimestamp() }, { merge: true });
  return cleanAd;
}

/**
 * Batch-update sponsor ad positions (side & order) after drag-and-drop on the Admin Canvas.
 */
export async function reorderSponsorAds(
  updates: Array<{ id: string; side: "left" | "right"; order: number }>
): Promise<void> {
  if (!db || updates.length === 0) return;
  const ref = doc(db, "analytics", "sponsor_ads");
  const snap = await getDoc(ref).catch(() => null);
  const existing: SponsorAd[] = Array.isArray(snap?.data()?.ads) ? snap!.data()!.ads : [];
  const updateMap = new Map(updates.map((u) => [u.id, u]));
  const now = Date.now();
  const nextAds = existing.map((ad) => {
    const u = updateMap.get(ad.id);
    if (!u) return ad;
    return {
      ...ad,
      side: u.side,
      order: u.order,
      updatedAtMs: now,
    };
  });
  await setDoc(ref, { ads: nextAds, updatedAt: serverTimestamp() }, { merge: true });
}

/**
 * Delete a sponsor ad from the Admin Dashboard.
 */
export async function deleteSponsorAd(adId: string): Promise<void> {
  if (!db) return;
  const ref = doc(db, "analytics", "sponsor_ads");
  const snap = await getDoc(ref).catch(() => null);
  const existing: SponsorAd[] = Array.isArray(snap?.data()?.ads) ? snap!.data()!.ads : [];
  const nextAds = existing.filter((a) => a.id !== adId);
  await setDoc(ref, { ads: nextAds, updatedAt: serverTimestamp() }, { merge: true });
}

/**
 * Toggle a sponsor ad active/paused state.
 */
export async function toggleSponsorAdActive(adId: string, active: boolean): Promise<void> {
  if (!db) return;
  const ref = doc(db, "analytics", "sponsor_ads");
  const snap = await getDoc(ref).catch(() => null);
  const existing: SponsorAd[] = Array.isArray(snap?.data()?.ads) ? snap!.data()!.ads : [];
  const nextAds = existing.map((a) =>
    a.id === adId ? { ...a, active, updatedAtMs: Date.now() } : a
  );
  await setDoc(ref, { ads: nextAds, updatedAt: serverTimestamp() }, { merge: true });
}

/**
 * Record an ad impression (once per session per ad).
 */
export async function recordAdImpression(adId: string): Promise<void> {
  if (!db || typeof window === "undefined" || !adId) return;
  const sessionKey = `mg_ad_imp_${adId}`;
  try {
    if (sessionStorage.getItem(sessionKey)) return;
    sessionStorage.setItem(sessionKey, "1");
  } catch {}

  try {
    const statsRef = doc(db, "analytics", "sponsor_ad_stats");
    await setDoc(
      statsRef,
      {
        [adId]: {
          impressions: increment(1),
        },
        lastUpdated: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {}
}

/**
 * Flush accumulated hover count, hover duration, and visible dwell time for an ad.
 */
export async function recordAdEngagement(
  adId: string,
  delta: { hoverCount?: number; hoverMs?: number; viewMs?: number }
): Promise<void> {
  if (!db || typeof window === "undefined" || !adId) return;
  const hoverCount = Math.max(0, Math.round(delta.hoverCount || 0));
  const hoverMs = Math.max(0, Math.min(300_000, Math.round(delta.hoverMs || 0)));
  const viewMs = Math.max(0, Math.min(600_000, Math.round(delta.viewMs || 0)));
  if (hoverCount === 0 && hoverMs === 0 && viewMs === 0) return;

  try {
    const statsRef = doc(db, "analytics", "sponsor_ad_stats");
    const updatePayload: Record<string, any> = {};
    if (hoverCount > 0) updatePayload.hoverCount = increment(hoverCount);
    if (hoverMs > 0) updatePayload.totalHoverMs = increment(hoverMs);
    if (viewMs > 0) updatePayload.totalViewMs = increment(viewMs);

    await setDoc(
      statsRef,
      {
        [adId]: updatePayload,
        lastUpdated: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {}
}

/**
 * Record a sponsor ad click + engagement context (hoverMs, viewMs, country, platform).
 */
export async function recordAdClick(
  ad: SponsorAd,
  context: { hoverMs?: number; viewMs?: number } = {}
): Promise<void> {
  if (!db || typeof window === "undefined") return;
  try {
    const now = Date.now();
    const platform = (window as any).__TAURI__ ? "Tauri Desktop" : "Web Browser";
    const geo = resolveClientGeo();
    const hoverMs = Math.max(0, Math.min(300_000, Math.round(context.hoverMs || 0)));
    const viewMs = Math.max(0, Math.min(600_000, Math.round(context.viewMs || 0)));

    const statsRef = doc(db, "analytics", "sponsor_ad_stats");
    await setDoc(
      statsRef,
      {
        [ad.id]: {
          clicks: increment(1),
          lastClickedAtMs: now,
        },
        lastUpdated: serverTimestamp(),
      },
      { merge: true }
    );

    const clicksRef = doc(db, "analytics", "sponsor_ad_clicks");
    const event: AdClickEvent = {
      id: `clk_${now}_${Math.random().toString(36).slice(2, 6)}`,
      adId: ad.id,
      adName: ad.name,
      side: ad.side,
      platform,
      hoverMs,
      viewMs,
      ...(geo.country ? { country: geo.country } : {}),
      ts: now,
    };
    await setDoc(
      clicksRef,
      {
        recent: arrayUnion(event),
        lastUpdated: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {}
}

export { EMPTY_AD_STATS };

// ============================================================================
// APP RELEASE & MANDATORY UPDATE GATE CONFIG (Admin Controlled)
// Stored under `analytics/app_release_config` for instant Firestore compatibility.
// ============================================================================

export interface AppReleaseConfig {
  minRequiredVersion: string;
  latestVersion: string;
  forceUpdateEnabled: boolean;
  title: string;
  message: string;
  storeUrl: string;
  storeDeepLink: string;
  directReleaseUrl: string;
  applyOnWebToo: boolean;
  updatedAtMs?: number;
}

export const DEFAULT_APP_RELEASE_CONFIG: AppReleaseConfig = {
  minRequiredVersion: "0.3.1",
  latestVersion: "0.3.1",
  forceUpdateEnabled: false,
  title: "Required Update Available",
  message:
    "A new version of Universal Media Grabber with critical platform fixes and faster downloads is ready on the Microsoft Store. Please update to continue.",
  storeUrl: "https://apps.microsoft.com/detail/9P7X3BD8387Q",
  storeDeepLink: "ms-windows-store://pdp/?ProductId=9P7X3BD8387Q",
  directReleaseUrl: "https://github.com/I-m-a-m-4/media-grabber/releases/latest",
  applyOnWebToo: false,
};

/**
 * Fetch the remote mandatory update / release configuration.
 */
export async function fetchAppReleaseConfig(): Promise<AppReleaseConfig> {
  if (!db) return DEFAULT_APP_RELEASE_CONFIG;
  try {
    const snap = await getDoc(doc(db, "analytics", "app_release_config"));
    if (!snap.exists()) return DEFAULT_APP_RELEASE_CONFIG;
    const d = snap.data() || {};
    return {
      minRequiredVersion: String(d.minRequiredVersion || DEFAULT_APP_RELEASE_CONFIG.minRequiredVersion),
      latestVersion: String(d.latestVersion || DEFAULT_APP_RELEASE_CONFIG.latestVersion),
      forceUpdateEnabled: Boolean(d.forceUpdateEnabled),
      title: String(d.title || DEFAULT_APP_RELEASE_CONFIG.title),
      message: String(d.message || DEFAULT_APP_RELEASE_CONFIG.message),
      storeUrl: String(d.storeUrl || DEFAULT_APP_RELEASE_CONFIG.storeUrl),
      storeDeepLink: String(d.storeDeepLink || DEFAULT_APP_RELEASE_CONFIG.storeDeepLink),
      directReleaseUrl: String(d.directReleaseUrl || DEFAULT_APP_RELEASE_CONFIG.directReleaseUrl),
      applyOnWebToo: Boolean(d.applyOnWebToo),
      updatedAtMs: Number(d.updatedAtMs) || undefined,
    };
  } catch {
    return DEFAULT_APP_RELEASE_CONFIG;
  }
}

/**
 * Save remote mandatory update / release configuration from Admin Dashboard.
 */
export async function saveAppReleaseConfig(
  cfg: Omit<AppReleaseConfig, "updatedAtMs">
): Promise<AppReleaseConfig> {
  if (!db) throw new Error("Firestore not initialized");
  const clean: AppReleaseConfig = {
    minRequiredVersion: cfg.minRequiredVersion.trim().replace(/^app-v|^v/i, "") || "0.3.1",
    latestVersion: cfg.latestVersion.trim().replace(/^app-v|^v/i, "") || "0.3.1",
    forceUpdateEnabled: Boolean(cfg.forceUpdateEnabled),
    title: cfg.title.trim() || DEFAULT_APP_RELEASE_CONFIG.title,
    message: cfg.message.trim() || DEFAULT_APP_RELEASE_CONFIG.message,
    storeUrl: cfg.storeUrl.trim() || DEFAULT_APP_RELEASE_CONFIG.storeUrl,
    storeDeepLink: cfg.storeDeepLink.trim() || DEFAULT_APP_RELEASE_CONFIG.storeDeepLink,
    directReleaseUrl: cfg.directReleaseUrl.trim() || DEFAULT_APP_RELEASE_CONFIG.directReleaseUrl,
    applyOnWebToo: Boolean(cfg.applyOnWebToo),
    updatedAtMs: Date.now(),
  };

  await setDoc(
    doc(db, "analytics", "app_release_config"),
    {
      ...clean,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  return clean;
}

export interface FeatureRequestItem {
  id: string;
  title: string;
  details: string;
  contact?: string;
  platform: string;
  country?: string;
  ts: number;
}

/**
 * Submit a user feature request directly to Firestore (`analytics/feature_requests`).
 */
export async function submitFeatureRequest(input: {
  title: string;
  details: string;
  contact?: string;
}): Promise<FeatureRequestItem> {
  if (!db) throw new Error("Firestore not initialized");
  const now = Date.now();
  const geo = resolveClientGeo();
  const platform =
    typeof window !== "undefined" &&
    ((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__)
      ? "Tauri Desktop"
      : "Web Browser";
  const cleanContact = input.contact?.trim().slice(0, 120) || "";

  const item: FeatureRequestItem = {
    id: `fr_${now}_${Math.random().toString(36).slice(2, 6)}`,
    title: input.title.trim().slice(0, 120),
    details: input.details.trim().slice(0, 1200),
    ...(cleanContact ? { contact: cleanContact } : {}),
    platform,
    ...(geo.country ? { country: geo.country } : {}),
    ts: now,
  };

  await setDoc(
    doc(db, "analytics", "feature_requests"),
    {
      items: arrayUnion(item),
      lastUpdated: serverTimestamp(),
    },
    { merge: true }
  );
  return item;
}

/**
 * Fetch submitted feature requests for Admin Dashboard.
 */
export async function fetchFeatureRequests(): Promise<FeatureRequestItem[]> {
  if (!db) return [];
  try {
    const snap = await getDoc(doc(db, "analytics", "feature_requests"));
    if (!snap.exists()) return [];
    const items = snap.data()?.items;
    if (!Array.isArray(items)) return [];
    return [...(items as FeatureRequestItem[])].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  } catch {
    return [];
  }
}



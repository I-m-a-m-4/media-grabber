import fs from "fs";
import path from "path";
import { execSync } from "child_process";

const TAURI_CONFIG_PATH = "src-tauri/tauri.conf.json";
const OUTPUT_FILE = "latest.json";
const REPO_SLUG = "I-m-a-m-4/media-grabber";

async function main() {
  try {
    const config = JSON.parse(fs.readFileSync(TAURI_CONFIG_PATH, "utf8"));
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const pkgVersion = pkg.version || config.version || config.package?.version || "0.3.1";
    const refName = process.env.GITHUB_REF_NAME || "";
    const tagName =
      process.env.RELEASE_TAG_NAME ||
      (/^(app-)?v\d+\.\d+\.\d+/.test(refName) ? refName : `app-v${pkgVersion}`);
    const version = tagName.replace(/^app-v|^v/, "");

    const latestJson = {
      version,
      notes: `Universal Media Grabber v${version} release.`,
      pub_date: new Date().toISOString(),
      platforms: {},
    };

    const bundleDir = "src-tauri/target/release/bundle";

    // Windows: strictly prioritize NSIS -setup.exe (currentUser) — never MSI (avoids UAC Admin prompt)
    const windowsPatterns = [
      { bin: /-setup\.exe$/, sig: /-setup\.exe\.sig$/ },
      { bin: /\.nsis\.zip$/, sig: /\.nsis\.zip\.sig$/ },
      { bin: /\.zip$/, sig: /\.zip\.sig$/, exclude: /\.app\.tar\.gz$/ },
      { bin: /\.exe$/, sig: /\.exe\.sig$/ },
    ];

    for (const pattern of windowsPatterns) {
      const binPath = findFile(bundleDir, pattern.bin, pattern.exclude);
      const sigPath = findFile(bundleDir, pattern.sig);
      if (binPath && sigPath) {
        const fileName = path.basename(binPath);
        const signature = fs.readFileSync(sigPath, "utf8").trim();
        const platformConfig = {
          signature,
          url: `https://github.com/${REPO_SLUG}/releases/download/${tagName}/${encodeURIComponent(fileName)}`,
        };
        latestJson.platforms["windows-x86_64"] = platformConfig;
        latestJson.platforms["windows-x86_64-nsis"] = platformConfig;
        break;
      }
    }

    // macOS
    const appPath = findFile(bundleDir, /\.app\.tar\.gz$/);
    const appSigPath = findFile(bundleDir, /\.app\.tar\.gz\.sig$/);
    if (appPath && appSigPath) {
      const fileName = path.basename(appPath);
      const signature = fs.readFileSync(appSigPath, "utf8").trim();
      const macConfig = {
        signature,
        url: `https://github.com/${REPO_SLUG}/releases/download/${tagName}/${encodeURIComponent(fileName)}`,
      };
      latestJson.platforms["darwin-x86_64"] = macConfig;
      latestJson.platforms["darwin-aarch64"] = macConfig;
    }

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(latestJson, null, 2));

    if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN) {
      try {
        execSync(`gh release download ${tagName} -p ${OUTPUT_FILE} --clobber`, { stdio: "ignore" });
        const existing = JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf8"));
        latestJson.platforms = { ...existing.platforms, ...latestJson.platforms };
        delete latestJson.platforms["windows-x86_64-msi"];
      } catch {
        // First upload for this tag
      }
      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(latestJson, null, 2));
      execSync(`gh release upload ${tagName} ${OUTPUT_FILE} --clobber`, { stdio: "inherit" });
      console.log(`Uploaded ${OUTPUT_FILE} to release ${tagName}`);
    } else {
      console.log(`Generated local ${OUTPUT_FILE} (no GITHUB_TOKEN set).`);
    }
  } catch (error) {
    console.error("Failed to generate latest.json:", error);
    process.exit(1);
  }
}

function findFile(dir, pattern, exclude) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir, { recursive: true });
  for (const file of files) {
    const fileStr = String(file);
    const fullPath = path.join(dir, fileStr);
    if (pattern.test(fileStr) && (!exclude || !exclude.test(fileStr)) && fs.statSync(fullPath).isFile()) {
      return fullPath;
    }
  }
  return null;
}

main();


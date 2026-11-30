use crate::security::{vet_url, SecurityReport};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use tauri_plugin_shell::ShellExt;

/// Locate a bundled sidecar binary (ffmpeg / deno) next to the app executable.
/// Release bundles ship `<name>.exe`; debug builds keep the target-triple suffix.
fn find_sidecar_tool(name: &str) -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let suffix = std::env::consts::EXE_SUFFIX;

    let direct = dir.join(format!("{}{}", name, suffix));
    if direct.exists() {
        return Some(direct);
    }

    for entry in std::fs::read_dir(&dir).ok()? {
        let path = entry.ok()?.path();
        let file_name = path.file_name()?.to_string_lossy().to_string();
        if file_name.starts_with(name) && file_name.ends_with(suffix) {
            return Some(path);
        }
    }

    None
}

/// Extra yt-dlp arguments so it can use the bundled ffmpeg (format merging and
/// MP3 extraction) and Deno (YouTube JavaScript challenges).
fn sidecar_runtime_args() -> Vec<String> {
    let mut args = Vec::new();

    if let Some(deno) = find_sidecar_tool("deno") {
        args.push("--js-runtimes".to_string());
        args.push(format!("deno:{}", deno.to_string_lossy()));
    }

    if let Some(ffmpeg) = find_sidecar_tool("ffmpeg") {
        if let Some(dir) = ffmpeg.parent() {
            args.push("--ffmpeg-location".to_string());
            args.push(dir.to_string_lossy().to_string());
        }
    }

    args
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct FormatInfo {
    pub format_id: String,
    pub ext: String,
    pub resolution: String,
    pub fps: Option<f64>,
    pub vcodec: String,
    pub acodec: String,
    pub filesize: Option<u64>,
    pub note: Option<String>,
    pub direct_url: Option<String>,
    pub asset_type: String, // "video", "audio", "image", "screenshot"
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct MediaInfo {
    pub title: String,
    pub description: Option<String>,
    pub thumbnail: Option<String>,
    pub duration: Option<f64>,
    pub uploader: Option<String>,
    pub site_name: Option<String>,
    pub formats: Vec<FormatInfo>,
    pub images: Vec<FormatInfo>,
    pub security: SecurityReport,
}

#[tauri::command]
pub async fn get_media_info(
    app_handle: tauri::AppHandle,
    url: String,
    browser_cookie: Option<String>,
) -> Result<MediaInfo, String> {
    let clean_url = url.trim();
    let cookie = browser_cookie.as_deref();

    // 1. Security Link Vetting & Auditing
    let security_report = vet_url(clean_url);

    if !security_report.is_safe {
        return Err(format!(
            "Security Warning: {}",
            security_report.warnings.join(" ")
        ));
    }

    // 2. Engine 1: Dedicated Instagram resolver (GraphQL Reels/Posts/Carousels + Embed fallback)
    // If a Reel/TV link returns 0 video formats, fall through to yt-dlp before using thumbnail-only fallback.
    let mut cached_ig_fallback: Option<MediaInfo> = None;
    let is_instagram = clean_url.contains("instagram.com") || clean_url.contains("instagr.am");
    if is_instagram {
        if let Ok(info) = fetch_instagram_info(clean_url, &security_report).await {
            let expects_video = clean_url.contains("/reel/")
                || clean_url.contains("/reels/")
                || clean_url.contains("/tv/");
            let has_video = info.formats.iter().any(|f| f.asset_type == "video");
            if has_video || (!expects_video && !info.images.is_empty()) {
                return Ok(info);
            }
            cached_ig_fallback = Some(info);
        }
    }

    // 3. Engine 2: Dedicated Twitter / X resolver (fast direct MP4 stream + photo carousel extraction)
    if clean_url.contains("twitter.com") || clean_url.contains("x.com") {
        if let Ok(info) = fetch_twitter_info(clean_url, &security_report).await {
            return Ok(info);
        }
    }

    // Attempt yt-dlp for video/audio streaming sites
    if security_report.category == "media_stream" {
        if let Ok(info) = fetch_yt_dlp_info(&app_handle, clean_url, &security_report, cookie).await {
            return Ok(info);
        }
    }

    // Dedicated TikTok fallback (HD video + audio + multi-photo slideshow carousels)
    if clean_url.contains("tiktok.com") {
        if let Ok(info) = fetch_tiktok_info(clean_url, &security_report).await {
            return Ok(info);
        }
    }

    // Dedicated Vimeo fallback (progressive MP4 + HLS via player.vimeo.com/config)
    if clean_url.contains("vimeo.com") {
        if let Ok(info) = fetch_vimeo_info(clean_url, &security_report).await {
            return Ok(info);
        }
    }

    // If Instagram yt-dlp also failed, return the cached image/fallback result if we have one
    if let Some(ig_info) = cached_ig_fallback {
        return Ok(ig_info);
    }

    // Dedicated YouTube fallback: if it's YouTube, try oEmbed + CDN stream resolver
    if clean_url.contains("youtube.com") || clean_url.contains("youtu.be") {
        return fetch_youtube_fallback_info(clean_url, &security_report).await;
    }

    // 3. Engine 2: App Store / Play Store extractor
    if security_report.category == "app_store" {
        if let Ok(info) = fetch_app_store_info(clean_url, &security_report).await {
            return Ok(info);
        }
    }

    // 4. Engine 3: Try yt-dlp fallback (in case unknown site is supported by yt-dlp)
    if let Ok(info) = fetch_yt_dlp_info(&app_handle, clean_url, &security_report, cookie).await {
        return Ok(info);
    }

    // 5. Engine 4: Generic Webpage & Direct Media Extractor
    fetch_generic_web_info(clean_url, &security_report).await
}

async fn fetch_twitter_info(
    url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    let re = Regex::new(r"(?i)status/(\d+)").unwrap();
    let tweet_id = re
        .captures(url)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str())
        .ok_or_else(|| "Invalid Twitter status URL".to_string())?;

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    let fx_url = format!("https://api.fxtwitter.com/status/{}", tweet_id);
    let resp = client.get(&fx_url).send().await.map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("fxtwitter returned HTTP {}", resp.status()));
    }

    let json_data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let tweet = json_data
        .get("tweet")
        .ok_or_else(|| "No tweet data found in response".to_string())?;

    let raw_text = tweet.get("text").and_then(|v| v.as_str()).unwrap_or("");
    let author_name = tweet
        .get("author")
        .and_then(|a| a.get("name"))
        .and_then(|n| n.as_str())
        .unwrap_or("Twitter User");
    let author_handle = tweet
        .get("author")
        .and_then(|a| a.get("screen_name"))
        .and_then(|n| n.as_str())
        .unwrap_or("");
    let avatar_url = tweet
        .get("author")
        .and_then(|a| a.get("avatar_url"))
        .and_then(|n| n.as_str());

    let title = if raw_text.len() > 90 {
        format!("{}...", &raw_text[..90])
    } else if !raw_text.is_empty() {
        raw_text.to_string()
    } else {
        format!("{}'s Video on X", author_name)
    };

    let uploader = format!("{} (@{})", author_name, author_handle);

    let mut formats_list = Vec::new();
    let mut images_list = Vec::new();
    let mut primary_thumb: Option<String> = None;
    let mut duration: Option<f64> = None;
    let mut seen_urls = std::collections::HashSet::new();

    let empty_arr = Vec::new();
    let videos = tweet
        .get("media")
        .and_then(|m| m.get("videos"))
        .and_then(|v| v.as_array())
        .or_else(|| {
            tweet
                .get("quote")
                .and_then(|q| q.get("media"))
                .and_then(|m| m.get("videos"))
                .and_then(|v| v.as_array())
        })
        .unwrap_or(&empty_arr);

    for (v_idx, vid) in videos.iter().enumerate() {
        if duration.is_none() {
            duration = vid.get("duration").and_then(|d| d.as_f64());
        }

        if let Some(thumb) = vid.get("thumbnail_url").and_then(|t| t.as_str()) {
            if primary_thumb.is_none() {
                primary_thumb = Some(thumb.to_string());
            }
            if !seen_urls.contains(thumb) {
                seen_urls.insert(thumb.to_string());
                images_list.push(FormatInfo {
                    format_id: format!("tw_thumb_{}", v_idx + 1),
                    ext: "jpg".to_string(),
                    resolution: "Video Poster Thumbnail".to_string(),
                    fps: None,
                    vcodec: "none".to_string(),
                    acodec: "none".to_string(),
                    filesize: None,
                    note: Some("Video Poster Thumbnail".to_string()),
                    direct_url: Some(thumb.to_string()),
                    asset_type: "image".to_string(),
                });
            }
        }

        if let Some(variants) = vid.get("variants").and_then(|vr| vr.as_array()) {
            let mut mp4_variants: Vec<&serde_json::Value> = variants
                .iter()
                .filter(|v| {
                    let ct = v.get("content_type").and_then(|c| c.as_str()).unwrap_or("");
                    let u = v.get("url").and_then(|c| c.as_str()).unwrap_or("");
                    ct == "video/mp4" || u.contains(".mp4")
                })
                .collect();

            mp4_variants.sort_by(|a, b| {
                let bit_a = a.get("bitrate").and_then(|x| x.as_u64()).unwrap_or(0);
                let bit_b = b.get("bitrate").and_then(|x| x.as_u64()).unwrap_or(0);
                bit_b.cmp(&bit_a)
            });

            for (f_idx, v) in mp4_variants.iter().enumerate() {
                if let Some(v_url) = v.get("url").and_then(|u| u.as_str()) {
                    if !seen_urls.contains(v_url) {
                        seen_urls.insert(v_url.to_string());

                        let res_re = Regex::new(r"/(\d+x\d+)/").unwrap();
                        let dim_str = res_re
                            .captures(v_url)
                            .and_then(|c| c.get(1))
                            .map(|m| m.as_str().to_string())
                            .unwrap_or_else(|| "HD Video".to_string());

                        formats_list.push(FormatInfo {
                            format_id: format!("tw_vid_{}_{}", v_idx + 1, f_idx + 1),
                            ext: "mp4".to_string(),
                            resolution: format!("MP4 Video ({})", dim_str),
                            fps: None,
                            vcodec: "h264".to_string(),
                            acodec: "aac".to_string(),
                            filesize: None,
                            note: Some(format!("Twitter Stream ({})", dim_str)),
                            direct_url: Some(v_url.to_string()),
                            asset_type: "video".to_string(),
                        });
                    }
                }
            }

            if let Some(highest_mp4) = mp4_variants.first() {
                if let Some(h_url) = highest_mp4.get("url").and_then(|u| u.as_str()) {
                    formats_list.push(FormatInfo {
                        format_id: format!("tw_audio_{}", v_idx + 1),
                        ext: "mp3".to_string(),
                        resolution: "Audio Only (MP3 Track)".to_string(),
                        fps: None,
                        vcodec: "none".to_string(),
                        acodec: "mp3".to_string(),
                        filesize: None,
                        note: Some("Original Audio Track".to_string()),
                        direct_url: Some(h_url.to_string()),
                        asset_type: "audio".to_string(),
                    });
                }
            }
        }
    }

    // Extract Photos / Multi-Image Carousels from tweet & quote tweet
    let photos = tweet
        .get("media")
        .and_then(|m| m.get("photos"))
        .and_then(|p| p.as_array())
        .or_else(|| {
            tweet
                .get("quote")
                .and_then(|q| q.get("media"))
                .and_then(|m| m.get("photos"))
                .and_then(|p| p.as_array())
        })
        .unwrap_or(&empty_arr);

    for (p_idx, photo) in photos.iter().enumerate() {
        if let Some(p_url) = photo.get("url").and_then(|u| u.as_str()) {
            if !seen_urls.contains(p_url) {
                seen_urls.insert(p_url.to_string());
                let w = photo.get("width").and_then(|v| v.as_u64());
                let h = photo.get("height").and_then(|v| v.as_u64());
                let res_label = match (w, h) {
                    (Some(width), Some(height)) => format!("{}x{}", width, height),
                    _ => "High Res Photo".to_string(),
                };
                if primary_thumb.is_none() {
                    primary_thumb = Some(p_url.to_string());
                }
                images_list.push(FormatInfo {
                    format_id: format!("tw_photo_{}", p_idx + 1),
                    ext: "jpg".to_string(),
                    resolution: res_label,
                    fps: None,
                    vcodec: "none".to_string(),
                    acodec: "none".to_string(),
                    filesize: None,
                    note: Some(format!("Twitter Photo {}", p_idx + 1)),
                    direct_url: Some(p_url.to_string()),
                    asset_type: "image".to_string(),
                });
            }
        }
    }

    if let Some(avatar) = avatar_url {
        if !seen_urls.contains(avatar) {
            seen_urls.insert(avatar.to_string());
            images_list.push(FormatInfo {
                format_id: "tw_avatar".to_string(),
                ext: "jpg".to_string(),
                resolution: "Author Avatar".to_string(),
                fps: None,
                vcodec: "none".to_string(),
                acodec: "none".to_string(),
                filesize: None,
                note: Some("Author Avatar".to_string()),
                direct_url: Some(avatar.to_string()),
                asset_type: "image".to_string(),
            });
        }
        if primary_thumb.is_none() {
            primary_thumb = Some(avatar.to_string());
        }
    }

    if formats_list.is_empty() && images_list.is_empty() {
        return Err("No media found in tweet".to_string());
    }

    Ok(MediaInfo {
        title,
        description: Some(raw_text.to_string()),
        thumbnail: primary_thumb,
        duration,
        uploader: Some(uploader),
        site_name: Some("Twitter / X".to_string()),
        formats: formats_list,
        images: images_list,
        security: security_report.clone(),
    })
}

fn decode_html_entities(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

fn clean_instagram_media_url(raw: &str) -> String {
    raw.replace(r#"\\/"#, "/")
        .replace(r#"\/"#, "/")
        .replace(r#"\u002f"#, "/")
        .replace(r#"\u002F"#, "/")
        .replace(r#"\u0026"#, "&")
        .replace(r#"\u00253D"#, "=")
        .replace(r#"\u00253d"#, "=")
        .replace(r#"\u002526"#, "&")
        .replace("&amp;", "&")
}

fn add_instagram_image(
    raw_url: &str,
    note: &str,
    images_list: &mut Vec<FormatInfo>,
    seen_urls: &mut std::collections::HashSet<String>,
    seen_filenames: &mut std::collections::HashSet<String>,
) {
    let mut clean = clean_instagram_media_url(raw_url);
    if clean.starts_with("//") {
        clean = format!("https:{}", clean);
    }
    if seen_urls.contains(&clean) {
        return;
    }
    seen_urls.insert(clean.clone());

    if let Ok(parsed) = url::Url::parse(&clean) {
        if let Some(seg) = parsed.path_segments().and_then(|mut s| s.next_back()) {
            if seg.contains(".jpg") || seg.contains(".png") || seg.contains(".webp") {
                if seen_filenames.contains(seg) {
                    return;
                }
                seen_filenames.insert(seg.to_string());
            }
        }
    }

    if clean.contains("rsrc.php")
        || clean.contains("/rsrc/")
        || clean.contains("static.cdninstagram.com")
        || clean.ends_with(".com")
        || clean.ends_with(".com/")
        || clean.len() < 35
    {
        return;
    }

    images_list.push(FormatInfo {
        format_id: format!("ig_img_{}", images_list.len() + 1),
        ext: "jpg".to_string(),
        resolution: "High Res Asset".to_string(),
        fps: None,
        vcodec: "none".to_string(),
        acodec: "none".to_string(),
        filesize: None,
        note: Some(note.to_string()),
        direct_url: Some(clean),
        asset_type: "image".to_string(),
    });
}

fn add_instagram_video(
    raw_url: &str,
    note: &str,
    formats_list: &mut Vec<FormatInfo>,
    seen_urls: &mut std::collections::HashSet<String>,
) {
    let mut clean = clean_instagram_media_url(raw_url);
    if clean.starts_with("//") {
        clean = format!("https:{}", clean);
    }
    if seen_urls.contains(&clean) {
        return;
    }
    seen_urls.insert(clean.clone());

    if clean.len() < 35 || clean.contains("rsrc.php") {
        return;
    }

    let vid_idx = formats_list.len() + 1;
    formats_list.push(FormatInfo {
        format_id: format!("ig_vid_{}", vid_idx),
        ext: "mp4".to_string(),
        resolution: "HD Video (MP4)".to_string(),
        fps: Some(30.0),
        vcodec: "h264".to_string(),
        acodec: "aac".to_string(),
        filesize: None,
        note: Some(note.to_string()),
        direct_url: Some(clean.clone()),
        asset_type: "video".to_string(),
    });

    formats_list.push(FormatInfo {
        format_id: format!("ig_audio_{}", vid_idx),
        ext: "mp3".to_string(),
        resolution: "Audio Only (MP3 Track)".to_string(),
        fps: None,
        vcodec: "none".to_string(),
        acodec: "mp3".to_string(),
        filesize: None,
        note: Some(format!("Audio - {}", note)),
        direct_url: Some(clean),
        asset_type: "audio".to_string(),
    });
}

fn instagram_shortcode_to_media_id(shortcode: &str) -> Option<String> {
    const ALPHABET: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    if shortcode.is_empty() || shortcode.len() > 28 {
        return None;
    }
    let mut id: u128 = 0;
    for ch in shortcode.chars() {
        let idx = ALPHABET.find(ch)? as u128;
        id = id.checked_mul(64)?.checked_add(idx)?;
    }
    Some(id.to_string())
}

fn collect_set_cookies(headers: &reqwest::header::HeaderMap, jar: &mut std::collections::HashMap<String, String>) {
    for val in headers.get_all(reqwest::header::SET_COOKIE) {
        if let Ok(s) = val.to_str() {
            if let Some(pair) = s.split(';').next() {
                if let Some(eq) = pair.find('=') {
                    let k = pair[..eq].trim().to_string();
                    let v = pair[eq + 1..].trim().to_string();
                    if !k.is_empty() {
                        jar.insert(k, v);
                    }
                }
            }
        }
    }
}

fn format_cookie_header(jar: &std::collections::HashMap<String, String>) -> String {
    jar.iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("; ")
}

async fn fetch_instagram_graphql(
    shortcode: &str,
    canonical_url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    let media_id = instagram_shortcode_to_media_id(shortcode)
        .ok_or_else(|| "Invalid Instagram shortcode".to_string())?;

    let ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36";
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    let mut jar: std::collections::HashMap<String, String> = std::collections::HashMap::new();

    // Step 1: GET Instagram root for initial cookies + LSD token
    let home_resp = client
        .get("https://www.instagram.com/")
        .header("User-Agent", ua)
        .header("sec-ch-ua", "\"Chromium\";v=\"146\", \"Not-A.Brand\";v=\"24\", \"Google Chrome\";v=\"146\"")
        .header("sec-ch-ua-mobile", "?0")
        .header("sec-ch-ua-platform", "\"macOS\"")
        .header("upgrade-insecure-requests", "1")
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("sec-fetch-site", "none")
        .header("sec-fetch-mode", "navigate")
        .header("sec-fetch-user", "?1")
        .header("sec-fetch-dest", "document")
        .send()
        .await
        .map_err(|e| e.to_string())?;

    collect_set_cookies(home_resp.headers(), &mut jar);
    let home_html = home_resp.text().await.unwrap_or_default();

    let lsd_re = Regex::new(r#""LSD",\[\],\{"token":"([^"]+)""#).unwrap();
    let lsd = lsd_re
        .captures(&home_html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_default();

    // Step 2: GET get_ruling_for_content to populate csrftoken & session cookies
    let ruling_url = format!(
        "https://www.instagram.com/api/v1/web/get_ruling_for_content/?content_type=MEDIA&target_id={}",
        media_id
    );
    let ruling_resp = client
        .get(&ruling_url)
        .header("User-Agent", ua)
        .header("sec-ch-ua", "\"Chromium\";v=\"146\", \"Not-A.Brand\";v=\"24\", \"Google Chrome\";v=\"146\"")
        .header("sec-ch-ua-mobile", "?0")
        .header("sec-ch-ua-platform", "\"macOS\"")
        .header("Accept", "*/*")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("x-ig-app-id", "936619743392459")
        .header("x-asbd-id", "359341")
        .header("x-ig-www-claim", "0")
        .header("Origin", "https://www.instagram.com")
        .header("Cookie", format_cookie_header(&jar))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    collect_set_cookies(ruling_resp.headers(), &mut jar);
    let csrf = jar
        .get("csrftoken")
        .cloned()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "No Instagram CSRF token".to_string())?;

    // Step 3: POST /api/graphql with PolarisLoggedOutDesktopWWWPostRootContentQuery
    let variables = format!("{{\"media_id\":\"{}\"}}", media_id);
    let form_body = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("lsd", &lsd)
        .append_pair("fb_api_caller_class", "RelayModern")
        .append_pair("fb_api_req_friendly_name", "PolarisLoggedOutDesktopWWWPostRootContentQuery")
        .append_pair("server_timestamps", "true")
        .append_pair("variables", &variables)
        .append_pair("doc_id", "27130156389949648")
        .finish();

    let gql_resp = client
        .post("https://www.instagram.com/api/graphql")
        .header("User-Agent", ua)
        .header("sec-ch-ua", "\"Chromium\";v=\"146\", \"Not-A.Brand\";v=\"24\", \"Google Chrome\";v=\"146\"")
        .header("sec-ch-ua-mobile", "?0")
        .header("sec-ch-ua-platform", "\"macOS\"")
        .header("Accept", "*/*")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("x-ig-app-id", "936619743392459")
        .header("x-asbd-id", "359341")
        .header("x-ig-www-claim", "0")
        .header("Origin", "https://www.instagram.com")
        .header("x-fb-friendly-name", "PolarisLoggedOutDesktopWWWPostRootContentQuery")
        .header("x-csrftoken", &csrf)
        .header("x-fb-lsd", &lsd)
        .header("x-requested-with", "XMLHttpRequest")
        .header("Referer", canonical_url)
        .header("Cookie", format_cookie_header(&jar))
        .body(form_body)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let raw_text = gql_resp.text().await.map_err(|e| e.to_string())?;
    let trimmed = raw_text.trim().trim_start_matches("for (;;);");
    if trimmed.starts_with('<') {
        return Err("Instagram returned HTML instead of GraphQL JSON".to_string());
    }
    let first_line = trimmed.lines().next().unwrap_or("");
    let parsed: serde_json::Value = serde_json::from_str(first_line).map_err(|e| e.to_string())?;

    let info = parsed
        .pointer("/data/xig_polaris_media/if_not_gated_logged_out")
        .ok_or_else(|| "Instagram media payload unavailable".to_string())?;

    let username = info.pointer("/user/username").and_then(|v| v.as_str()).unwrap_or("");
    let full_name = info.pointer("/user/full_name").and_then(|v| v.as_str()).unwrap_or("");
    let caption = info.pointer("/caption/text").and_then(|v| v.as_str()).unwrap_or("");

    let uploader = if !username.is_empty() {
        if !full_name.is_empty() {
            format!("Instagram • {} (@{})", full_name, username)
        } else {
            format!("Instagram • @{}", username)
        }
    } else {
        "Instagram".to_string()
    };

    let title = if !caption.is_empty() {
        let chars: Vec<char> = caption.chars().collect();
        if chars.len() > 90 {
            format!("{}...", chars[..90].iter().collect::<String>())
        } else {
            caption.to_string()
        }
    } else if !full_name.is_empty() {
        format!("{} on Instagram", full_name)
    } else {
        format!("Instagram Media ({})", shortcode)
    };

    let mut formats_list: Vec<FormatInfo> = Vec::new();
    let mut images_list: Vec<FormatInfo> = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();

    let mut extract_item = |item: &serde_json::Value, slide_idx: Option<usize>| {
        let orig_w = item.get("original_width").and_then(|v| v.as_u64());
        let orig_h = item.get("original_height").and_then(|v| v.as_u64());
        let slide_prefix = slide_idx.map(|i| format!("Slide {} • ", i)).unwrap_or_default();

        let mut item_has_video = false;
        if let Some(vids) = item.get("video_versions").and_then(|v| v.as_array()) {
            let mut sorted: Vec<&serde_json::Value> = vids.iter().collect();
            sorted.sort_by(|a, b| {
                let area_a = a.get("width").and_then(|v| v.as_u64()).unwrap_or(0)
                    * a.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
                let area_b = b.get("width").and_then(|v| v.as_u64()).unwrap_or(0)
                    * b.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
                area_b.cmp(&area_a).then_with(|| {
                    a.get("type")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(999)
                        .cmp(&b.get("type").and_then(|v| v.as_u64()).unwrap_or(999))
                })
            });

            let mut v_added = 0;
            for v in sorted {
                if let Some(raw_u) = v.get("url").and_then(|u| u.as_str()) {
                    let clean_u = clean_instagram_media_url(raw_u);
                    if clean_u.len() < 30 || seen_urls.contains(&clean_u) {
                        continue;
                    }
                    seen_urls.insert(clean_u.clone());
                    item_has_video = true;
                    v_added += 1;

                    let vw = v.get("width").and_then(|x| x.as_u64()).or(orig_w);
                    let vh = v.get("height").and_then(|x| x.as_u64()).or(orig_h);
                    let dim = match (vw, vh) {
                        (Some(w), Some(h)) => format!(" ({}x{})", w, h),
                        _ => String::new(),
                    };
                    let q_label = if v_added == 1 {
                        format!("{}HD Video{}", slide_prefix, dim)
                    } else {
                        format!("{}Video Quality {}{}", slide_prefix, v_added, dim)
                    };

                    let fid = format!("ig_vid_{}", formats_list.len() + 1);
                    formats_list.push(FormatInfo {
                        format_id: fid.clone(),
                        ext: "mp4".to_string(),
                        resolution: q_label.clone(),
                        fps: Some(30.0),
                        vcodec: "h264".to_string(),
                        acodec: "aac".to_string(),
                        filesize: None,
                        note: Some(format!("{}Instagram MP4 (Video + Audio)", slide_prefix)),
                        direct_url: Some(clean_u.clone()),
                        asset_type: "video".to_string(),
                    });

                    if v_added == 1 {
                        formats_list.push(FormatInfo {
                            format_id: format!("{}_audio", fid),
                            ext: "mp3".to_string(),
                            resolution: format!("{}Audio Only (MP3 Track)", slide_prefix),
                            fps: None,
                            vcodec: "none".to_string(),
                            acodec: "mp3".to_string(),
                            filesize: None,
                            note: Some(format!("{}Extracted Audio Track", slide_prefix)),
                            direct_url: Some(clean_u),
                            asset_type: "audio".to_string(),
                        });
                    }
                }
            }
        }

        // Best candidate full-res image / video cover poster
        if let Some(cands) = item
            .pointer("/image_versions2/candidates")
            .and_then(|c| c.as_array())
        {
            if let Some(best) = cands.iter().max_by_key(|c| {
                c.get("width").and_then(|v| v.as_u64()).unwrap_or(0)
                    * c.get("height").and_then(|v| v.as_u64()).unwrap_or(0)
            }) {
                if let Some(raw_img) = best.get("url").and_then(|u| u.as_str()) {
                    let clean_img = clean_instagram_media_url(raw_img);
                    if clean_img.len() > 30 && !seen_urls.contains(&clean_img) {
                        seen_urls.insert(clean_img.clone());
                        let iw = best.get("width").and_then(|v| v.as_u64()).or(orig_w);
                        let ih = best.get("height").and_then(|v| v.as_u64()).or(orig_h);
                        let res_label = match (iw, ih) {
                            (Some(w), Some(h)) => format!("{}x{}", w, h),
                            _ => "Original HD Image".to_string(),
                        };
                        let note = if item_has_video {
                            format!("{}Video Cover Poster", slide_prefix)
                        } else {
                            format!("{}Original Full-Res Photo", slide_prefix)
                        };
                        images_list.push(FormatInfo {
                            format_id: format!("ig_img_{}", images_list.len() + 1),
                            ext: "jpg".to_string(),
                            resolution: res_label,
                            fps: None,
                            vcodec: "none".to_string(),
                            acodec: "none".to_string(),
                            filesize: None,
                            note: Some(note),
                            direct_url: Some(clean_img),
                            asset_type: "image".to_string(),
                        });
                    }
                }
            }
        }
    };

    if let Some(slides) = info.get("carousel_media").and_then(|c| c.as_array()) {
        if !slides.is_empty() {
            for (idx, slide) in slides.iter().enumerate() {
                extract_item(slide, Some(idx + 1));
            }
        } else {
            extract_item(info, None);
        }
    } else {
        extract_item(info, None);
    }

    if formats_list.is_empty() && images_list.is_empty() {
        return Err("No Instagram media items in GraphQL payload".to_string());
    }

    let primary_thumb = images_list.first().and_then(|i| i.direct_url.clone());

    Ok(MediaInfo {
        title,
        description: Some(if caption.is_empty() {
            format!("Instagram media by {}", uploader)
        } else {
            caption.to_string()
        }),
        thumbnail: primary_thumb,
        duration: info.get("video_duration").and_then(|d| d.as_f64()),
        uploader: Some(uploader),
        site_name: Some("Instagram".to_string()),
        formats: formats_list,
        images: images_list,
        security: security_report.clone(),
    })
}

async fn fetch_tiktok_info(
    url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let api_url = format!(
        "https://www.tikwm.com/api/?url={}&hd=1",
        url::form_urlencoded::byte_serialize(url.as_bytes()).collect::<String>()
    );
    let resp = client.get(&api_url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("TikWM returned HTTP {}", resp.status()));
    }
    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let d = json.get("data").ok_or_else(|| "No TikTok data".to_string())?;

    let fix = |raw: &str| {
        if raw.starts_with("//") {
            format!("https:{}", raw)
        } else {
            raw.to_string()
        }
    };

    let title = d.get("title").and_then(|v| v.as_str()).unwrap_or("TikTok Media").to_string();
    let uploader = d
        .pointer("/author/nickname")
        .or_else(|| d.pointer("/author/unique_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("TikTok Creator");
    let thumb = d
        .get("origin_cover")
        .or_else(|| d.get("cover"))
        .and_then(|v| v.as_str())
        .map(fix);

    let mut formats_list = Vec::new();
    let mut images_list = Vec::new();
    let mut seen = std::collections::HashSet::new();

    if let Some(hd) = d.get("hdplay").and_then(|v| v.as_str()) {
        let u = fix(hd);
        if !u.is_empty() && seen.insert(u.clone()) {
            formats_list.push(FormatInfo {
                format_id: "tiktok_hd_no_wm".to_string(),
                ext: "mp4".to_string(),
                resolution: "1080p Full HD (No Watermark)".to_string(),
                fps: Some(30.0),
                vcodec: "h264".to_string(),
                acodec: "aac".to_string(),
                filesize: d.get("hd_size").and_then(|v| v.as_u64()),
                note: Some("Full HD MP4 without Watermark".to_string()),
                direct_url: Some(u),
                asset_type: "video".to_string(),
            });
        }
    }
    if let Some(play) = d.get("play").and_then(|v| v.as_str()) {
        let u = fix(play);
        if !u.is_empty() && seen.insert(u.clone()) {
            formats_list.push(FormatInfo {
                format_id: "tiktok_play_no_wm".to_string(),
                ext: "mp4".to_string(),
                resolution: "HD Video (No Watermark)".to_string(),
                fps: Some(30.0),
                vcodec: "h264".to_string(),
                acodec: "aac".to_string(),
                filesize: d.get("size").and_then(|v| v.as_u64()),
                note: Some("MP4 Video without Watermark".to_string()),
                direct_url: Some(u),
                asset_type: "video".to_string(),
            });
        }
    }
    if let Some(music) = d.get("music").and_then(|v| v.as_str()) {
        let u = fix(music);
        if !u.is_empty() {
            formats_list.push(FormatInfo {
                format_id: "tiktok_music_mp3".to_string(),
                ext: "mp3".to_string(),
                resolution: "Audio Only (MP3 Track)".to_string(),
                fps: None,
                vcodec: "none".to_string(),
                acodec: "mp3".to_string(),
                filesize: None,
                note: Some("Original TikTok Audio Track".to_string()),
                direct_url: Some(u),
                asset_type: "audio".to_string(),
            });
        }
    }

    if let Some(slides) = d.get("images").and_then(|v| v.as_array()) {
        for (idx, s) in slides.iter().enumerate() {
            if let Some(raw_img) = s.as_str() {
                let u = fix(raw_img);
                if !u.is_empty() && seen.insert(u.clone()) {
                    images_list.push(FormatInfo {
                        format_id: format!("tiktok_slide_{}", idx + 1),
                        ext: "jpg".to_string(),
                        resolution: "Original HD Slide".to_string(),
                        fps: None,
                        vcodec: "none".to_string(),
                        acodec: "none".to_string(),
                        filesize: None,
                        note: Some(format!("TikTok Carousel Slide {}", idx + 1)),
                        direct_url: Some(u),
                        asset_type: "image".to_string(),
                    });
                }
            }
        }
    }

    if let Some(ref t) = thumb {
        if seen.insert(t.clone()) {
            images_list.push(FormatInfo {
                format_id: "tiktok_cover".to_string(),
                ext: "jpg".to_string(),
                resolution: "Video Poster Cover".to_string(),
                fps: None,
                vcodec: "none".to_string(),
                acodec: "none".to_string(),
                filesize: None,
                note: Some("TikTok Cover Thumbnail".to_string()),
                direct_url: Some(t.clone()),
                asset_type: "image".to_string(),
            });
        }
    }

    if formats_list.is_empty() && images_list.is_empty() {
        return Err("No TikTok media found".to_string());
    }

    Ok(MediaInfo {
        title: title.clone(),
        description: Some(title),
        thumbnail: thumb.or_else(|| images_list.first().and_then(|i| i.direct_url.clone())),
        duration: d.get("duration").and_then(|v| v.as_f64()),
        uploader: Some(format!("TikTok • {}", uploader)),
        site_name: Some("TikTok".to_string()),
        formats: formats_list,
        images: images_list,
        security: security_report.clone(),
    })
}

fn extract_vimeo_id(url: &str) -> Option<String> {
    let re = Regex::new(
        r"(?i)vimeo\.com/(?:video/|channels/[^/]+/|groups/[^/]+/videos/|event/)?(\d+)",
    )
    .ok()?;
    re.captures(url)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

async fn fetch_vimeo_info(
    url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    let video_id = extract_vimeo_id(url).ok_or_else(|| "Invalid Vimeo video ID".to_string())?;

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let cfg_url = format!("https://player.vimeo.com/video/{}/config", video_id);
    let mut cfg_opt: Option<serde_json::Value> = None;

    if let Ok(resp) = client
        .get(&cfg_url)
        .header(reqwest::header::REFERER, "https://vimeo.com/")
        .send()
        .await
    {
        if resp.status().is_success() {
            cfg_opt = resp.json::<serde_json::Value>().await.ok();
        }
    }

    // Fallback: scrape window.playerConfig from player.vimeo.com/video/<id>
    if cfg_opt.is_none() {
        let player_url = format!("https://player.vimeo.com/video/{}", video_id);
        if let Ok(resp) = client
            .get(&player_url)
            .header(reqwest::header::REFERER, "https://vimeo.com/")
            .send()
            .await
        {
            if let Ok(html) = resp.text().await {
                if let Some(idx) = html.find("window.playerConfig") {
                    if let Some(eq_idx) = html[idx..].find('=') {
                        let after = html[idx + eq_idx + 1..].trim_start();
                        if let Some(end_idx) = after.find("</script>") {
                            let raw_json = after[..end_idx].trim().trim_end_matches(';');
                            cfg_opt = serde_json::from_str::<serde_json::Value>(raw_json).ok();
                        }
                    }
                }
            }
        }
    }

    let cfg = cfg_opt.ok_or_else(|| "Could not fetch Vimeo player config".to_string())?;
    let video = cfg
        .get("video")
        .ok_or_else(|| "Missing video metadata in Vimeo config".to_string())?;
    let files = cfg
        .pointer("/request/files")
        .ok_or_else(|| "Missing stream files in Vimeo config".to_string())?;

    let mut formats_list = Vec::new();
    let mut seen = std::collections::HashSet::new();

    if let Some(prog) = files.get("progressive").and_then(|p| p.as_array()) {
        let mut sorted: Vec<&serde_json::Value> = prog.iter().collect();
        sorted.sort_by(|a, b| {
            let ha = a.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
            let hb = b.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
            hb.cmp(&ha)
        });

        for p in sorted {
            if let Some(stream_u) = p.get("url").and_then(|v| v.as_str()) {
                if stream_u.is_empty() || !seen.insert(stream_u.to_string()) {
                    continue;
                }
                let h = p.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
                let w = p.get("width").and_then(|v| v.as_u64()).unwrap_or(0);
                let quality = p
                    .get("quality")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| {
                        if h > 0 {
                            format!("{}p", h)
                        } else {
                            "HD Video".to_string()
                        }
                    });
                let fps = p.get("fps").and_then(|v| v.as_f64()).or(Some(30.0));
                let note = if w > 0 && h > 0 {
                    format!("Vimeo Progressive MP4 ({}x{})", w, h)
                } else {
                    "Vimeo Progressive MP4".to_string()
                };
                formats_list.push(FormatInfo {
                    format_id: format!("vimeo_mp4_{}", formats_list.len() + 1),
                    ext: "mp4".to_string(),
                    resolution: quality,
                    fps,
                    vcodec: "h264".to_string(),
                    acodec: "aac".to_string(),
                    filesize: None,
                    note: Some(note),
                    direct_url: Some(stream_u.to_string()),
                    asset_type: "video".to_string(),
                });
            }
        }
    }

    if formats_list.is_empty() {
        if let Some(cdns) = files.pointer("/hls/cdns").and_then(|c| c.as_object()) {
            let default_cdn = files
                .pointer("/hls/default_cdn")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let chosen = cdns
                .get(default_cdn)
                .or_else(|| cdns.values().next())
                .and_then(|c| c.get("url"))
                .and_then(|u| u.as_str());
            if let Some(hls_u) = chosen {
                formats_list.push(FormatInfo {
                    format_id: "vimeo_hls_1".to_string(),
                    ext: "mp4".to_string(),
                    resolution: "HLS Adaptive HD".to_string(),
                    fps: Some(30.0),
                    vcodec: "h264".to_string(),
                    acodec: "aac".to_string(),
                    filesize: None,
                    note: Some("Vimeo HLS Video Stream".to_string()),
                    direct_url: Some(hls_u.to_string()),
                    asset_type: "video".to_string(),
                });
            }
        }
    }

    if let Some(first_stream) = formats_list.first().and_then(|f| f.direct_url.clone()) {
        formats_list.push(FormatInfo {
            format_id: "vimeo_audio".to_string(),
            ext: "mp3".to_string(),
            resolution: "Audio Only (MP3 Track)".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "mp3".to_string(),
            filesize: None,
            note: Some("Extracted Vimeo Audio Track".to_string()),
            direct_url: Some(first_stream),
            asset_type: "audio".to_string(),
        });
    }

    let mut images_list = Vec::new();
    let thumb = video
        .pointer("/thumbs/1280")
        .or_else(|| video.pointer("/thumbs/960"))
        .or_else(|| video.pointer("/thumbs/base"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    if let Some(ref t) = thumb {
        images_list.push(FormatInfo {
            format_id: "vimeo_thumb".to_string(),
            ext: "jpg".to_string(),
            resolution: "High Res Thumbnail".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "none".to_string(),
            filesize: None,
            note: Some("Vimeo Video Cover".to_string()),
            direct_url: Some(t.clone()),
            asset_type: "image".to_string(),
        });
    }

    if formats_list.is_empty() && images_list.is_empty() {
        return Err("No Vimeo streams found".to_string());
    }

    let title = video
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Vimeo Video")
        .to_string();
    let uploader = video
        .pointer("/owner/name")
        .and_then(|v| v.as_str())
        .map(|n| format!("Vimeo • {}", n))
        .unwrap_or_else(|| "Vimeo".to_string());

    Ok(MediaInfo {
        title: title.clone(),
        description: Some(title),
        thumbnail: thumb,
        duration: video.get("duration").and_then(|v| v.as_f64()),
        uploader: Some(uploader),
        site_name: Some("Vimeo".to_string()),
        formats: formats_list,
        images: images_list,
        security: security_report.clone(),
    })
}

async fn fetch_instagram_info(
    url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    // Follow /share/ or instagr.am redirects first
    let mut effective_url = url.to_string();
    if url.contains("instagr.am") || url.contains("/share/") {
        if let Ok(c) = reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36")
            .timeout(std::time::Duration::from_secs(6))
            .build()
        {
            if let Ok(r) = c.get(url).send().await {
                let final_u = r.url().to_string();
                if final_u.contains("instagram.com") {
                    effective_url = final_u;
                }
            }
        }
    }

    let clean_url = effective_url.split('?').next().unwrap_or(&effective_url).trim_end_matches('/');

    let post_re = Regex::new(r"(?i)instagram\.com/(?:[^/]+/)?(?:p|reel|reels|tv)/([^/?#&]+)").unwrap();
    let profile_re = Regex::new(r"(?i)instagram\.com/([^/?#&]+)").unwrap();

    let post_id = post_re
        .captures(clean_url)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    // 1. Primary zero-auth GraphQL extractor (extracts Reels MP4, Posts, and ALL Carousel slides!)
    if let Some(ref pid) = post_id {
        let canonical = format!("https://www.instagram.com/reel/{}", pid);
        if let Ok(gql_info) = fetch_instagram_graphql(pid, &canonical, security_report).await {
            return Ok(gql_info);
        }
    }

    let username = if post_id.is_none() {
        profile_re
            .captures(clean_url)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().replace('@', ""))
    } else {
        None
    };

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1")
        .build()
        .map_err(|e| e.to_string())?;

    let mut title = if let Some(ref pid) = post_id {
        format!("Instagram Post ({})", pid)
    } else if let Some(ref u) = username {
        format!("@{} Instagram Profile", u)
    } else {
        "Instagram Media".to_string()
    };

    let mut description: Option<String> = None;
    let uploader = if let Some(ref u) = username {
        Some(format!("Instagram • @{}", u))
    } else {
        Some("Instagram".to_string())
    };

    let mut formats_list: Vec<FormatInfo> = Vec::new();
    let mut images_list: Vec<FormatInfo> = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();
    let mut seen_filenames = std::collections::HashSet::new();

    let fetch_urls = if let Some(ref pid) = post_id {
        vec![
            format!("https://www.instagram.com/p/{}/embed/captioned/", pid),
            format!("https://www.instagram.com/p/{}/", pid),
            format!("https://www.instagram.com/reel/{}/embed/captioned/", pid),
        ]
    } else if let Some(ref u) = username {
        vec![
            format!("https://www.instagram.com/{}/embed/", u),
            format!("https://www.instagram.com/{}/", u),
        ]
    } else {
        vec![url.to_string()]
    };

    let og_title_re = Regex::new(r#"(?i)<meta\s+(?:property|name)=["']og:title["']\s+content=["']([^"']+)["']"#).unwrap();
    let og_desc_re = Regex::new(r#"(?i)<meta\s+(?:property|name)=["']og:description["']\s+content=["']([^"']+)["']"#).unwrap();
    let og_img_re = Regex::new(r#"(?i)<meta\s+(?:property|name)=["']og:image["']\s+content=["']([^"']+)["']"#).unwrap();
    let cdn_re = Regex::new(r#"(?i)https?:\\?/\\?/[^\s"'\\<>]*(?:scontent|fbcdn)[^\s"'\\<>]*"#).unwrap();
    let video_re = Regex::new(r#"(?i)<video[^>]+src=["']([^"']+)["']"#).unwrap();
    let video_json_re = Regex::new(r#"(?i)"video_url"\s*:\s*"([^"]+)""#).unwrap();

    for f_url in fetch_urls {
        if let Ok(resp) = client
            .get(&f_url)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(html) = resp.text().await {
                    if let Some(caps) = og_title_re.captures(&html) {
                        if let Some(m) = caps.get(1) {
                            let raw_t = decode_html_entities(m.as_str());
                            if !raw_t.is_empty() {
                                title = raw_t;
                            }
                        }
                    }

                    if let Some(caps) = og_desc_re.captures(&html) {
                        if let Some(m) = caps.get(1) {
                            let raw_d = decode_html_entities(m.as_str());
                            if !raw_d.is_empty() && description.is_none() {
                                description = Some(raw_d);
                            }
                        }
                    }

                    if let Some(caps) = og_img_re.captures(&html) {
                        if let Some(m) = caps.get(1) {
                            add_instagram_image(
                                m.as_str(),
                                "Cover Art / Poster",
                                &mut images_list,
                                &mut seen_urls,
                                &mut seen_filenames,
                            );
                        }
                    }

                    for caps in video_re.captures_iter(&html) {
                        if let Some(m) = caps.get(1) {
                            add_instagram_video(
                                m.as_str(),
                                "Instagram Video Stream",
                                &mut formats_list,
                                &mut seen_urls,
                            );
                        }
                    }

                    for caps in video_json_re.captures_iter(&html) {
                        if let Some(m) = caps.get(1) {
                            add_instagram_video(
                                m.as_str(),
                                "Instagram Video Stream",
                                &mut formats_list,
                                &mut seen_urls,
                            );
                        }
                    }

                    for caps in cdn_re.captures_iter(&html) {
                        if let Some(m) = caps.get(0) {
                            let raw_cdn = m.as_str();
                            if raw_cdn.contains(".mp4") {
                                add_instagram_video(
                                    raw_cdn,
                                    "Instagram Video Stream",
                                    &mut formats_list,
                                    &mut seen_urls,
                                );
                            } else if !raw_cdn.contains("s150x150") {
                                let note = format!("Instagram Media Asset {}", images_list.len() + 1);
                                add_instagram_image(
                                    raw_cdn,
                                    &note,
                                    &mut images_list,
                                    &mut seen_urls,
                                    &mut seen_filenames,
                                );
                            }
                        }
                    }
                }
            }
        }
    }

    if images_list.is_empty() && formats_list.is_empty() {
        return Err("Could not extract media assets from this Instagram link. The post may be private or expired.".to_string());
    }

    let primary_thumb = images_list.first().and_then(|img| img.direct_url.clone());

    Ok(MediaInfo {
        title,
        description,
        thumbnail: primary_thumb,
        duration: None,
        uploader,
        site_name: Some("Instagram".to_string()),
        formats: formats_list,
        images: images_list,
        security: security_report.clone(),
    })
}

async fn fetch_youtube_fallback_info(
    url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    let re = Regex::new(r"(?:v=|\/|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})").unwrap();
    let video_id = re
        .captures(url)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str())
        .ok_or_else(|| "Invalid YouTube video link format.".to_string())?;

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    let oembed_url = format!(
        "https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={}&format=json",
        video_id
    );
    let resp = client.get(&oembed_url).send().await.map_err(|e| e.to_string())?;

    if resp.status().as_u16() == 404 || resp.status().as_u16() == 400 {
        return Err("This YouTube video is unavailable, private, or has been removed. Please verify the URL.".to_string());
    }

    if !resp.status().is_success() {
        return Err(format!("YouTube lookup returned HTTP {}. Please check your link.", resp.status()));
    }

    let oembed_json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let title = oembed_json
        .get("title")
        .and_then(|t| t.as_str())
        .unwrap_or("YouTube Video")
        .to_string();
    let author = oembed_json
        .get("author_name")
        .and_then(|a| a.as_str())
        .unwrap_or("YouTube Creator")
        .to_string();

    let primary_thumb = format!("https://i.ytimg.com/vi/{}/maxresdefault.jpg", video_id);

    let images_list = vec![
        FormatInfo {
            format_id: "yt_thumb_maxres".to_string(),
            ext: "jpg".to_string(),
            resolution: "1280x720 (MaxRes HD)".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "none".to_string(),
            filesize: None,
            note: Some("HD Video Poster Thumbnail (1080p/720p)".to_string()),
            direct_url: Some(format!("https://i.ytimg.com/vi/{}/maxresdefault.jpg", video_id)),
            asset_type: "image".to_string(),
        },
        FormatInfo {
            format_id: "yt_thumb_hq".to_string(),
            ext: "jpg".to_string(),
            resolution: "480x360 (HQ)".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "none".to_string(),
            filesize: None,
            note: Some("High Quality Video Thumbnail".to_string()),
            direct_url: Some(format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video_id)),
            asset_type: "image".to_string(),
        },
        FormatInfo {
            format_id: "yt_thumb_mq".to_string(),
            ext: "jpg".to_string(),
            resolution: "320x180 (MQ)".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "none".to_string(),
            filesize: None,
            note: Some("Medium Video Thumbnail".to_string()),
            direct_url: Some(format!("https://i.ytimg.com/vi/{}/mqdefault.jpg", video_id)),
            asset_type: "image".to_string(),
        },
        FormatInfo {
            format_id: "yt_thumb_sd".to_string(),
            ext: "jpg".to_string(),
            resolution: "640x480 (SD)".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "none".to_string(),
            filesize: None,
            note: Some("Standard Definition Video Thumbnail".to_string()),
            direct_url: Some(format!("https://i.ytimg.com/vi/{}/sddefault.jpg", video_id)),
            asset_type: "image".to_string(),
        },
    ];

    let formats_list = vec![
        FormatInfo {
            format_id: "yt_best".to_string(),
            ext: "mp4".to_string(),
            resolution: "Best Available HD (MP4)".to_string(),
            fps: Some(60.0),
            vcodec: "h264".to_string(),
            acodec: "aac".to_string(),
            filesize: None,
            note: Some("Full Resolution Direct Stream".to_string()),
            direct_url: None,
            asset_type: "video".to_string(),
        },
        FormatInfo {
            format_id: "yt_1080p".to_string(),
            ext: "mp4".to_string(),
            resolution: "1080p Full HD (MP4)".to_string(),
            fps: Some(60.0),
            vcodec: "h264".to_string(),
            acodec: "aac".to_string(),
            filesize: None,
            note: Some("Crisp 1080p Video Stream".to_string()),
            direct_url: None,
            asset_type: "video".to_string(),
        },
        FormatInfo {
            format_id: "yt_720p".to_string(),
            ext: "mp4".to_string(),
            resolution: "720p HD (MP4)".to_string(),
            fps: Some(60.0),
            vcodec: "h264".to_string(),
            acodec: "aac".to_string(),
            filesize: None,
            note: Some("High Definition 720p Stream".to_string()),
            direct_url: None,
            asset_type: "video".to_string(),
        },
        FormatInfo {
            format_id: "yt_480p".to_string(),
            ext: "mp4".to_string(),
            resolution: "480p SD (MP4)".to_string(),
            fps: Some(30.0),
            vcodec: "h264".to_string(),
            acodec: "aac".to_string(),
            filesize: None,
            note: Some("Standard Definition 480p Stream".to_string()),
            direct_url: None,
            asset_type: "video".to_string(),
        },
        FormatInfo {
            format_id: "yt_360p".to_string(),
            ext: "mp4".to_string(),
            resolution: "360p SD (MP4)".to_string(),
            fps: Some(30.0),
            vcodec: "h264".to_string(),
            acodec: "aac".to_string(),
            filesize: None,
            note: Some("Low Bandwidth 360p Stream".to_string()),
            direct_url: None,
            asset_type: "video".to_string(),
        },
        FormatInfo {
            format_id: "yt_audio".to_string(),
            ext: "mp3".to_string(),
            resolution: "Audio Only (MP3 Track)".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "mp3".to_string(),
            filesize: None,
            note: Some("Standalone Audio Stream".to_string()),
            direct_url: None,
            asset_type: "audio".to_string(),
        },
    ];

    Ok(MediaInfo {
        title,
        description: Some(format!("Source: {} • YouTube", author)),
        thumbnail: Some(primary_thumb),
        duration: None,
        uploader: Some(author),
        site_name: Some("YouTube".to_string()),
        formats: formats_list,
        images: images_list,
        security: security_report.clone(),
    })
}

async fn fetch_yt_dlp_info(
    app_handle: &tauri::AppHandle,
    url: &str,
    security_report: &SecurityReport,
    browser_cookie: Option<&str>,
) -> Result<MediaInfo, String> {
    let allow_carousel = url.contains("instagram.com")
        || url.contains("instagr.am")
        || url.contains("tiktok.com")
        || url.contains("twitter.com")
        || url.contains("x.com")
        || url.contains("reddit.com")
        || url.contains("pinterest.com");

    let mut args = vec![
        "--dump-single-json".to_string(),
        "--no-warnings".to_string(),
    ];

    if allow_carousel {
        args.push("--playlist-end".to_string());
        args.push("20".to_string());
    } else {
        args.push("--no-playlist".to_string());
    }

    if let Some(cookie) = browser_cookie {
        if !cookie.trim().is_empty() {
            args.push("--cookies-from-browser".to_string());
            args.push(cookie.trim().to_string());
        }
    }

    args.extend(sidecar_runtime_args());
    args.push(url.to_string());

    let sidecar_command = app_handle
        .shell()
        .sidecar("yt-dlp")
        .map_err(|e| format!("Failed to create sidecar command: {}", e))?
        .args(args);

    let output = sidecar_command
        .output()
        .await
        .map_err(|e| format!("Failed to execute yt-dlp: {}", e))?;

    if !output.status.success() {
        return Err(format!(
            "yt-dlp failed: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    let json_str = String::from_utf8_lossy(&output.stdout);
    let first_line = json_str.lines().next().unwrap_or("{}");

    let parsed: serde_json::Value =
        serde_json::from_str(first_line).map_err(|e| format!("Failed to parse JSON: {}", e))?;

    let entries: Vec<&serde_json::Value> = parsed
        .get("entries")
        .and_then(|e| e.as_array())
        .filter(|arr| !arr.is_empty())
        .map(|arr| arr.iter().collect())
        .unwrap_or_else(|| vec![&parsed]);
    let is_multi_entry = entries.len() > 1;

    let mut formats_list = Vec::new();
    let mut images_list = Vec::new();
    let mut seen_thumbs = std::collections::HashSet::new();

    for (entry_idx, entry) in entries.iter().enumerate() {
        let slide_prefix = if is_multi_entry {
            format!("Slide {} • ", entry_idx + 1)
        } else {
            String::new()
        };
        let mut entry_formats: Vec<(u8, u64, FormatInfo)> = Vec::new();

        if let Some(formats) = entry.get("formats").and_then(|f| f.as_array()) {
            for fmt in formats {
                let format_id = fmt
                    .get("format_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let ext = fmt
                    .get("ext")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let protocol = fmt
                    .get("protocol")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let height = fmt.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
                let resolution = fmt
                    .get("resolution")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let vcodec = fmt
                    .get("vcodec")
                    .and_then(|v| v.as_str())
                    .unwrap_or("none")
                    .to_string();
                let acodec = fmt
                    .get("acodec")
                    .and_then(|v| v.as_str())
                    .unwrap_or("none")
                    .to_string();
                let filesize = fmt.get("filesize").and_then(|v| v.as_u64());
                let fps = fmt.get("fps").and_then(|v| v.as_f64());
                let raw_note = fmt
                    .get("format_note")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");

                if format_id.is_empty()
                    || ext == "mhtml"
                    || protocol == "mhtml"
                    || raw_note == "storyboard"
                    || (vcodec == "none" && acodec == "none")
                {
                    continue;
                }

                let has_video = vcodec != "none";
                let has_audio = acodec != "none";
                let rank: u8 = if has_video && has_audio {
                    3
                } else if has_video {
                    2
                } else {
                    1
                };
                let asset_type = if has_video {
                    "video".to_string()
                } else {
                    "audio".to_string()
                };
                let note = if has_video && has_audio {
                    format!("{}{} • Video + Audio", slide_prefix, if raw_note.is_empty() { &resolution } else { raw_note })
                } else if has_video {
                    format!("{}{} • Video (Auto-Merges Audio)", slide_prefix, if raw_note.is_empty() { &resolution } else { raw_note })
                } else {
                    format!("{}{}", slide_prefix, if raw_note.is_empty() { "Audio Only Track" } else { raw_note })
                };

                entry_formats.push((
                    rank,
                    height,
                    FormatInfo {
                        format_id,
                        ext,
                        resolution: format!("{}{}", slide_prefix, resolution),
                        fps,
                        vcodec,
                        acodec,
                        filesize,
                        note: Some(note),
                        direct_url: if is_multi_entry {
                            fmt.get("url").and_then(|u| u.as_str()).map(|s| s.to_string())
                        } else {
                            None
                        },
                        asset_type,
                    },
                ));
            }
        }

        // Prioritize combined video+audio, then highest resolution video, then audio
        entry_formats.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
        let take_limit = if is_multi_entry { 3 } else { entry_formats.len() };
        for (_, _, f) in entry_formats.into_iter().take(take_limit) {
            formats_list.push(f);
        }

        if let Some(thumb) = entry.get("thumbnail").and_then(|v| v.as_str()) {
            if seen_thumbs.insert(thumb.to_string()) {
                images_list.push(FormatInfo {
                    format_id: format!("thumb_cover_{}", images_list.len() + 1),
                    ext: "jpg".to_string(),
                    resolution: if is_multi_entry {
                        format!("Slide {} Cover", entry_idx + 1)
                    } else {
                        "Cover Art / Poster".to_string()
                    },
                    fps: None,
                    vcodec: "none".to_string(),
                    acodec: "none".to_string(),
                    filesize: None,
                    note: Some(if is_multi_entry {
                        format!("Slide {} Thumbnail", entry_idx + 1)
                    } else {
                        "Main Thumbnail".to_string()
                    }),
                    direct_url: Some(thumb.to_string()),
                    asset_type: "image".to_string(),
                });
            }
        }
    }

    let thumbnail = parsed
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or_else(|| images_list.first().and_then(|i| i.direct_url.clone()));

    Ok(MediaInfo {
        title: parsed
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Media Stream")
            .to_string(),
        description: parsed
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        thumbnail,
        duration: parsed.get("duration").and_then(|v| v.as_f64()),
        uploader: parsed
            .get("uploader")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        site_name: parsed
            .get("extractor")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        formats: formats_list,
        images: images_list,
        security: security_report.clone(),
    })
}

async fn fetch_app_store_info(
    url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch App Store page: {}", e))?;

    let html = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read HTML: {}", e))?;

    // Extract Title
    let title_re = Regex::new(r#"(?i)<meta\s+property="og:title"\s+content="([^"]+)"#).unwrap();
    let title = title_re
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| "App Store Listing".to_string());

    // Extract Description
    let desc_re =
        Regex::new(r#"(?i)<meta\s+(?:property="og:description"|name="description")\s+content="([^"]+)"#)
            .unwrap();
    let description = desc_re
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    // Extract Icon/Thumbnail
    let icon_re = Regex::new(r#"(?i)<meta\s+property="og:image"\s+content="([^"]+)"#).unwrap();
    let thumbnail = icon_re
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    // Extract Screenshots (Apple App Store, Google Play Store, Microsoft Store img & srcset URLs)
    let img_src_re = Regex::new(r#"(?i)https://is[0-9]-ssl\.mzstatic\.com/image/thumb/[^"'\s\)]+"#).unwrap();
    let play_img_re = Regex::new(r#"(?i)https://play-lh\.googleusercontent\.com/[^"'\s\)]+"#).unwrap();
    let ms_img_re = Regex::new(r#"(?i)https://store-images\.s-microsoft\.com/image/[^"'\s\)\?#]+"#).unwrap();
    let ms_img_re2 = Regex::new(r#"(?i)https://store-images\.microsoft\.com/image/[^"'\s\)\?#]+"#).unwrap();
    let generic_img_re = Regex::new(r#"(?i)<img[^>]+src=["'](https?://[^"'\s]+)["']"#).unwrap();

    let mut images_list = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();

    if let Some(ref thumb) = thumbnail {
        seen_urls.insert(thumb.clone());
        images_list.push(FormatInfo {
            format_id: "app_icon".to_string(),
            ext: "png".to_string(),
            resolution: "App Icon".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "none".to_string(),
            filesize: None,
            note: Some("App Icon High Res".to_string()),
            direct_url: Some(thumb.clone()),
            asset_type: "image".to_string(),
        });
    }

    let mut screenshot_idx = 1;

    let add_screenshot = |img_url: String, list: &mut Vec<FormatInfo>, seen: &mut std::collections::HashSet<String>, idx: &mut usize| {
        if !seen.contains(&img_url) && !img_url.contains("data:image") && !img_url.ends_with(".svg") {
            seen.insert(img_url.clone());
            list.push(FormatInfo {
                format_id: format!("app_screenshot_{}", *idx),
                ext: "png".to_string(),
                resolution: "App Screenshot".to_string(),
                fps: None,
                vcodec: "none".to_string(),
                acodec: "none".to_string(),
                filesize: None,
                note: Some(format!("Screenshot {}", *idx)),
                direct_url: Some(img_url),
                asset_type: "screenshot".to_string(),
            });
            *idx += 1;
        }
    };

    // 1. Microsoft Store Screenshot CDNs
    for cap in ms_img_re.find_iter(&html) {
        add_screenshot(cap.as_str().to_string(), &mut images_list, &mut seen_urls, &mut screenshot_idx);
    }
    for cap in ms_img_re2.find_iter(&html) {
        add_screenshot(cap.as_str().to_string(), &mut images_list, &mut seen_urls, &mut screenshot_idx);
    }

    // 2. Apple App Store Screenshots
    for cap in img_src_re.find_iter(&html) {
        add_screenshot(cap.as_str().to_string(), &mut images_list, &mut seen_urls, &mut screenshot_idx);
    }

    // 3. Google Play Screenshots
    for cap in play_img_re.find_iter(&html) {
        add_screenshot(cap.as_str().to_string(), &mut images_list, &mut seen_urls, &mut screenshot_idx);
    }

    // 4. Generic App Page Screenshots (<img src="...">)
    for cap in generic_img_re.captures_iter(&html) {
        if let Some(m) = cap.get(1) {
            let u = m.as_str().to_string();
            if u.contains("screenshot") || u.contains("slide") || u.contains("screen") || u.contains("store-images") {
                add_screenshot(u, &mut images_list, &mut seen_urls, &mut screenshot_idx);
            }
        }
    }


    Ok(MediaInfo {
        title,
        description,
        thumbnail: thumbnail.clone(),
        duration: None,
        uploader: Some(security_report.domain.clone()),
        site_name: Some("App Store Listing".to_string()),
        formats: Vec::new(),
        images: images_list,
        security: security_report.clone(),
    })
}

fn resolve_web_url(base: &Option<url::Url>, candidate: &str) -> String {
    // HTML often escapes query separators as &amp; which breaks signed CDN URLs.
    let decoded = decode_html_entities(candidate.trim());
    let trimmed = decoded.trim();
    if trimmed.starts_with("//") {
        return format!("https:{}", trimmed);
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed.to_string();
    }
    if let Some(ref b) = base {
        if let Ok(joined) = b.join(trimmed) {
            return joined.to_string();
        }
    }
    trimmed.to_string()
}

const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const PREVIEW_UA: &str = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";

/// Cloudflare and friends answer browser-shaped requests with a JS challenge
/// page instead of the real document.
fn looks_like_bot_challenge(status: u16, html: &str) -> bool {
    if status == 401 || status == 403 || status == 429 || status == 503 {
        return true;
    }
    let lower = html.to_lowercase();
    lower.contains("attention required! | cloudflare")
        || lower.contains("just a moment...")
        || lower.contains("cf-browser-verification")
        || lower.contains("enable javascript and cookies to continue")
        || lower.contains("checking your browser before accessing")
        || lower.contains("cf-error-details")
}

/// Fetch a page, retrying with a link-preview crawler user agent when the site
/// puts a bot wall in front of normal requests (LinkedIn, X, many news sites).
async fn fetch_page_html(client: &reqwest::Client, url: &str) -> Result<String, String> {
    let first = client
        .get(url)
        .header(reqwest::header::USER_AGENT, BROWSER_UA)
        .header(
            reqwest::header::ACCEPT,
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .header(reqwest::header::ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|e| format!("Failed to fetch web page: {}", e))?;

    let status = first.status().as_u16();
    let body = first.text().await.unwrap_or_default();
    if status < 400 && !looks_like_bot_challenge(status, &body) {
        return Ok(body);
    }

    let second = client
        .get(url)
        .header(reqwest::header::USER_AGENT, PREVIEW_UA)
        .header(
            reqwest::header::ACCEPT,
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .send()
        .await
        .map_err(|e| format!("Failed to fetch web page: {}", e))?;

    let status2 = second.status().as_u16();
    let body2 = second.text().await.unwrap_or_default();
    if status2 < 400 && !looks_like_bot_challenge(status2, &body2) {
        return Ok(body2);
    }

    let domain = url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|s| s.to_string()))
        .unwrap_or_default();

    let hint = if domain.contains("linkedin.com") {
        "LinkedIn blocks automated requests (Cloudflare). Open the page in your browser, right-click the logo or cover image, choose \"Copy image address\" and paste that URL here."
    } else if domain.contains("instagram.com") {
        "Instagram blocks automated requests for this page. Open the post in your browser, copy the image or video address and paste it here."
    } else {
        "This site blocks automated access with bot protection. Open it in your browser, copy the direct image or video address and paste that URL here."
    };

    Err(format!("{} (HTTP {})", hint, status2))
}

fn add_video_stream_item(
    raw_url: &str,
    note: &str,
    resolution: &str,
    base: &Option<url::Url>,
    formats_list: &mut Vec<FormatInfo>,
    seen_urls: &mut std::collections::HashSet<String>,
) {
    let full_url = resolve_web_url(base, raw_url);
    if full_url.is_empty() || seen_urls.contains(&full_url) {
        return;
    }
    seen_urls.insert(full_url.clone());
    let idx = formats_list.len() + 1;
    let is_m3u8 = full_url.contains(".m3u8");

    formats_list.push(FormatInfo {
        format_id: format!("web_vid_{}", idx),
        ext: "mp4".to_string(),
        resolution: if is_m3u8 { "HLS Adaptive HD".to_string() } else { resolution.to_string() },
        fps: Some(30.0),
        vcodec: "h264".to_string(),
        acodec: "aac".to_string(),
        filesize: None,
        note: Some(note.to_string()),
        direct_url: Some(full_url.clone()),
        asset_type: "video".to_string(),
    });

    formats_list.push(FormatInfo {
        format_id: format!("web_audio_{}", idx),
        ext: "mp3".to_string(),
        resolution: "Audio Only (MP3 Track)".to_string(),
        fps: None,
        vcodec: "none".to_string(),
        acodec: "mp3".to_string(),
        filesize: None,
        note: Some(format!("Extracted Audio ({})", note)),
        direct_url: Some(full_url),
        asset_type: "audio".to_string(),
    });
}

fn add_audio_stream_item(
    raw_url: &str,
    note: &str,
    base: &Option<url::Url>,
    formats_list: &mut Vec<FormatInfo>,
    seen_urls: &mut std::collections::HashSet<String>,
) {
    let full_url = resolve_web_url(base, raw_url);
    if full_url.is_empty() || seen_urls.contains(&full_url) {
        return;
    }
    seen_urls.insert(full_url.clone());
    let idx = formats_list.len() + 1;
    formats_list.push(FormatInfo {
        format_id: format!("web_audio_stream_{}", idx),
        ext: "mp3".to_string(),
        resolution: "Audio Track (MP3)".to_string(),
        fps: None,
        vcodec: "none".to_string(),
        acodec: "mp3".to_string(),
        filesize: None,
        note: Some(note.to_string()),
        direct_url: Some(full_url),
        asset_type: "audio".to_string(),
    });
}

async fn fetch_generic_web_info(
    url: &str,
    security_report: &SecurityReport,
) -> Result<MediaInfo, String> {
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    // Check if direct file link
    if security_report.category == "direct_media" {
        let ext = security_report
            .file_extension
            .clone()
            .unwrap_or_else(|| "bin".to_string());
        let is_video = ["mp4", "webm", "mkv", "mov", "avi"].contains(&ext.as_str());
        let is_audio = ["mp3", "m4a", "wav", "flac"].contains(&ext.as_str());

        let filename = url
            .split('/')
            .last()
            .unwrap_or("direct_media")
            .split('?')
            .next()
            .unwrap_or("direct_media");

        let mut formats_list = Vec::new();
        let mut images_list = Vec::new();

        let asset_item = FormatInfo {
            format_id: "direct_file".to_string(),
            ext: ext.clone(),
            resolution: "Original Stream".to_string(),
            fps: None,
            vcodec: if is_video { "h246/vp9".to_string() } else { "none".to_string() },
            acodec: if is_audio || is_video { "aac/mp3".to_string() } else { "none".to_string() },
            filesize: None,
            note: Some("Direct Media Download".to_string()),
            direct_url: Some(url.to_string()),
            asset_type: if is_video {
                "video".to_string()
            } else if is_audio {
                "audio".to_string()
            } else {
                "image".to_string()
            },
        };

        if is_video || is_audio {
            formats_list.push(asset_item);
        } else {
            images_list.push(asset_item);
        }

        return Ok(MediaInfo {
            title: filename.to_string(),
            description: Some("Direct File Asset".to_string()),
            thumbnail: if !is_video && !is_audio {
                Some(url.to_string())
            } else {
                None
            },
            duration: None,
            uploader: Some(security_report.domain.clone()),
            site_name: Some("Direct File Source".to_string()),
            formats: formats_list,
            images: images_list,
            security: security_report.clone(),
        });
    }

    // Scrape Webpage HTML (with bot-wall fallback)
    let html = fetch_page_html(&client, url).await?;

    // Extract Title
    let og_title = Regex::new(r#"(?i)<meta\s+property="og:title"\s+content="([^"]+)"#).unwrap();
    let title_tag = Regex::new(r#"(?i)<title[^>]*>([^<]+)</title>"#).unwrap();

    let title = og_title
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| decode_html_entities(m.as_str()))
        .or_else(|| {
            title_tag
                .captures(&html)
                .and_then(|c| c.get(1))
                .map(|m| decode_html_entities(m.as_str().trim()))
        })
        .unwrap_or_else(|| "Web Page Asset".to_string());

    // Extract Description
    let desc_re =
        Regex::new(r#"(?i)<meta\s+(?:property="og:description"|name="description")\s+content="([^"]+)"#)
            .unwrap();
    let description = desc_re
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    // Extract Hero / Og Image
    let og_img_re = Regex::new(r#"(?i)<meta\s+property="og:image"\s+content="([^"]+)"#).unwrap();
    let mut thumbnail = og_img_re
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| decode_html_entities(m.as_str()));

    let mut images_list = Vec::new();
    let mut formats_list = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();

    if let Some(ref thumb) = thumbnail {
        seen_urls.insert(thumb.clone());
        images_list.push(FormatInfo {
            format_id: "hero_og_image".to_string(),
            ext: "jpg".to_string(),
            resolution: "Og:Image Header".to_string(),
            fps: None,
            vcodec: "none".to_string(),
            acodec: "none".to_string(),
            filesize: None,
            note: Some("Page Primary Image".to_string()),
            direct_url: Some(thumb.clone()),
            asset_type: "image".to_string(),
        });
    }

    let parsed_base = url::Url::parse(url).ok();

    // 1. OpenGraph & Twitter Card Video Sniffer
    let og_vid_re = Regex::new(r#"(?i)<meta\s+(?:property|name)=["']og:video(?::url|:secure_url)?["']\s+content=["']([^"']+)["']"#).unwrap();
    let og_vid_rev_re = Regex::new(r#"(?i)<meta\s+content=["']([^"']+)["']\s+(?:property|name)=["']og:video(?::url|:secure_url)?["']"#).unwrap();
    let tw_vid_re = Regex::new(r#"(?i)<meta\s+(?:property|name)=["']twitter:player:stream["']\s+content=["']([^"']+)["']"#).unwrap();
    let og_aud_re = Regex::new(r#"(?i)<meta\s+(?:property|name)=["']og:audio(?::url|:secure_url)?["']\s+content=["']([^"']+)["']"#).unwrap();

    for cap in og_vid_re.captures_iter(&html) {
        if let Some(m) = cap.get(1) {
            add_video_stream_item(m.as_str(), "OpenGraph Video Stream", "Original HD", &parsed_base, &mut formats_list, &mut seen_urls);
        }
    }
    for cap in og_vid_rev_re.captures_iter(&html) {
        if let Some(m) = cap.get(1) {
            add_video_stream_item(m.as_str(), "OpenGraph Video Stream", "Original HD", &parsed_base, &mut formats_list, &mut seen_urls);
        }
    }
    for cap in tw_vid_re.captures_iter(&html) {
        if let Some(m) = cap.get(1) {
            add_video_stream_item(m.as_str(), "Twitter Player Stream", "Original HD", &parsed_base, &mut formats_list, &mut seen_urls);
        }
    }
    for cap in og_aud_re.captures_iter(&html) {
        if let Some(m) = cap.get(1) {
            add_audio_stream_item(m.as_str(), "OpenGraph Audio Stream", &parsed_base, &mut formats_list, &mut seen_urls);
        }
    }

    // 2. HTML5 <video> & <source> tags
    let video_src_re = Regex::new(r#"(?i)<video[^>]+src=["']([^"'\s]+)["']"#).unwrap();
    for cap in video_src_re.captures_iter(&html) {
        if let Some(v_match) = cap.get(1) {
            add_video_stream_item(v_match.as_str(), "HTML5 Embedded Video", "Standard HD", &parsed_base, &mut formats_list, &mut seen_urls);
        }
    }

    let source_src_re = Regex::new(r#"(?i)<source[^>]+src=["']([^"'\s]+)["']"#).unwrap();
    for cap in source_src_re.captures_iter(&html) {
        if let Some(s_match) = cap.get(1) {
            let s_url = s_match.as_str();
            if s_url.contains(".mp4") || s_url.contains(".webm") || s_url.contains(".m3u8") || s_url.contains(".mov") {
                add_video_stream_item(s_url, "HTML5 Source Stream", "Standard HD", &parsed_base, &mut formats_list, &mut seen_urls);
            } else if s_url.contains(".mp3") || s_url.contains(".m4a") || s_url.contains(".wav") || s_url.contains(".aac") {
                add_audio_stream_item(s_url, "HTML5 Audio Source", &parsed_base, &mut formats_list, &mut seen_urls);
            }
        }
    }

    // 3. HTML5 <audio> tags
    let audio_src_re = Regex::new(r#"(?i)<audio[^>]+src=["']([^"'\s]+)["']"#).unwrap();
    for cap in audio_src_re.captures_iter(&html) {
        if let Some(a_match) = cap.get(1) {
            add_audio_stream_item(a_match.as_str(), "HTML5 Audio Track", &parsed_base, &mut formats_list, &mut seen_urls);
        }
    }

    // 4. Recursive Iframe Embed Resolver (YouTube, Vimeo, etc.)
    let iframe_re = Regex::new(r#"(?i)<iframe[^>]+src=["']([^"'\s]+)["']"#).unwrap();
    let yt_embed_re = Regex::new(r#"(?i)(?:youtube(?:-nocookie)?\.com/embed/|youtu\.be/)([a-zA-Z0-9_-]{11})"#).unwrap();

    for cap in iframe_re.captures_iter(&html) {
        if let Some(iframe_match) = cap.get(1) {
            let iframe_url = resolve_web_url(&parsed_base, iframe_match.as_str());
            if let Some(yt_cap) = yt_embed_re.captures(&iframe_url) {
                if let Some(vid_id) = yt_cap.get(1) {
                    let yt_canonical = format!("https://www.youtube.com/watch?v={}", vid_id.as_str());
                    if let Ok(yt_info) = fetch_youtube_fallback_info(&yt_canonical, security_report).await {
                        for mut f in yt_info.formats {
                            f.note = Some(format!("Embedded YouTube ({})", f.note.unwrap_or_else(|| f.resolution.clone())));
                            formats_list.push(f);
                        }
                        for img in yt_info.images {
                            images_list.push(img);
                        }
                        if thumbnail.is_none() {
                            thumbnail = yt_info.thumbnail;
                        }
                    }
                }
            } else if iframe_url.contains("vimeo.com") {
                add_video_stream_item(&iframe_url, "Embedded Vimeo Player", "Vimeo Stream", &parsed_base, &mut formats_list, &mut seen_urls);
            }
        }
    }

    // 5. In-Page Streaming Manifests & Direct MP4s in <script> and HTML
    let stream_manifest_re = Regex::new(r#"(?i)https?://[^\s"'<>\\]+?\.(m3u8|mp4|webm)(?:\?[^\s"'<>\\]*)?"#).unwrap();
    let mut manifest_count = 0;
    for cap in stream_manifest_re.captures_iter(&html) {
        if let Some(m) = cap.get(0) {
            let raw_s = m.as_str();
            if !raw_s.contains("doubleclick")
                && !raw_s.contains("analytics")
                && !raw_s.contains("facebook")
                && !raw_s.contains("googlesyndication")
                && !raw_s.contains("adservice")
            {
                manifest_count += 1;
                let is_m3u8 = raw_s.contains(".m3u8");
                add_video_stream_item(
                    raw_s,
                    if is_m3u8 { "HLS Streaming Manifest" } else { "Direct Video Asset" },
                    if is_m3u8 { "HLS Adaptive HD" } else { "Original Stream" },
                    &parsed_base,
                    &mut formats_list,
                    &mut seen_urls,
                );
                if manifest_count >= 8 {
                    break;
                }
            }
        }
    }

    // 6. Scrape embedded <img> tags (incl. lazy-loaded attributes)
    let img_src_re = Regex::new(
        r#"(?i)<(?:img|source)[^>]+(?:src|data-src|data-delayed-url|data-ghost-url|data-original)=["']([^"'\s]+)["']"#,
    )
    .unwrap();
    let mut img_idx = 1;
    for cap in img_src_re.captures_iter(&html) {
        if let Some(img_match) = cap.get(1) {
            let img_raw = img_match.as_str();
            let img_url = resolve_web_url(&parsed_base, img_raw);
            if !seen_urls.contains(&img_url)
                && !img_url.ends_with(".svg")
                && !img_url.contains("data:image")
                && img_url.len() > 10
            {
                seen_urls.insert(img_url.clone());
                images_list.push(FormatInfo {
                    format_id: format!("page_img_{}", img_idx),
                    ext: "png".to_string(),
                    resolution: "Page Graphic / Screenshot".to_string(),
                    fps: None,
                    vcodec: "none".to_string(),
                    acodec: "none".to_string(),
                    filesize: None,
                    note: Some(format!("Page Asset {}", img_idx)),
                    direct_url: Some(img_url),
                    asset_type: "image".to_string(),
                });
                img_idx += 1;
                if img_idx > 25 {
                    break;
                }
            }
        }
    }

    let mut final_security = security_report.clone();
    if !formats_list.is_empty() {
        final_security.category = "media_stream".to_string();
    }

    Ok(MediaInfo {
        title,
        description,
        thumbnail: thumbnail.clone(),
        duration: None,
        uploader: Some(security_report.domain.clone()),
        site_name: if !formats_list.is_empty() {
            Some(format!("{} Media Source", security_report.domain))
        } else {
            Some("Web Media Extractor".to_string())
        },
        formats: formats_list,
        images: images_list,
        security: final_security,
    })
}

#[tauri::command]
pub async fn download_media(
    app_handle: tauri::AppHandle,
    url: String,
    format_id: Option<String>,
    audio_only: bool,
    browser_cookie: Option<String>,
    direct_url: Option<String>,
) -> Result<String, String> {
    let download_dir = dirs::download_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| ".".to_string());

    // If direct_url is provided (for App Store screenshots, images, direct file downloads)
    if let Some(mut d_url) = direct_url {
        if !d_url.trim().is_empty() {
            // If direct_url is an embed player URL (e.g. player.vimeo.com/video/<id>), resolve its stream first
            if d_url.contains("player.vimeo.com/video/") && !d_url.contains(".mp4") && !d_url.contains(".m3u8") {
                let dummy_sec = vet_url(&d_url);
                if let Ok(v_info) = fetch_vimeo_info(&d_url, &dummy_sec).await {
                    if let Some(best) = v_info
                        .formats
                        .iter()
                        .find(|f| f.asset_type == "video")
                        .and_then(|f| f.direct_url.clone())
                    {
                        d_url = best;
                    }
                }
            }

            let is_hls = d_url.contains(".m3u8");
            let is_extract_audio = audio_only
                || format_id
                    .as_deref()
                    .map_or(false, |f| f.ends_with("_audio") || f == "yt_audio" || f == "vimeo_audio");

            if is_hls || (is_extract_audio && (d_url.contains(".mp4") || d_url.contains(".webm") || is_hls)) {
                let output_template = format!("{}/%(title)s.%(ext)s", download_dir);
                let mut args = vec![
                    d_url,
                    "-o".to_string(),
                    output_template,
                    "--no-playlist".to_string(),
                ];
                if url.contains("vimeo.com") {
                    args.push("--referer".to_string());
                    args.push("https://vimeo.com/".to_string());
                }
                args.extend(sidecar_runtime_args());
                if is_extract_audio {
                    args.push("-x".to_string());
                    args.push("--audio-format".to_string());
                    args.push("mp3".to_string());
                }
                let sidecar_command = app_handle
                    .shell()
                    .sidecar("yt-dlp")
                    .map_err(|e| format!("Failed to create sidecar command: {}", e))?
                    .args(args);

                let output = sidecar_command
                    .output()
                    .await
                    .map_err(|e| format!("Failed to execute yt-dlp: {}", e))?;

                if !output.status.success() {
                    return Err(format!(
                        "yt-dlp stream extraction failed: {}",
                        String::from_utf8_lossy(&output.stderr)
                    ));
                }

                return Ok("Download complete! Stream saved to your Downloads folder.".to_string());
            }

            return download_direct_file(&d_url, &download_dir).await;
        }
    }

    // Otherwise use yt-dlp sidecar
    let output_template = format!("{}/%(title)s.%(ext)s", download_dir);

    let mut args = vec![
        url.clone(),
        "-o".to_string(),
        output_template.clone(),
        "--no-playlist".to_string(),
    ];
    args.extend(sidecar_runtime_args());

    if audio_only || format_id.as_deref() == Some("yt_audio") || format_id.as_deref() == Some("vimeo_audio") {
        args.push("-x".to_string());
        args.push("--audio-format".to_string());
        args.push("mp3".to_string());
    } else if let Some(ref fid) = format_id {
        if fid != "direct_file"
            && !fid.starts_with("app_")
            && !fid.starts_with("page_")
            && !fid.starts_with("web_")
            && !fid.starts_with("embedded_")
            && !fid.starts_with("vimeo_")
        {
            args.push("-f".to_string());
            match fid.as_str() {
                "yt_best" => args.push("bv*+ba/b".to_string()),
                "yt_1080p" => args.push("bv*[height<=1080]+ba/b[height<=1080]/b".to_string()),
                "yt_720p" => args.push("bv*[height<=720]+ba/b[height<=720]/b".to_string()),
                "yt_480p" => args.push("bv*[height<=480]+ba/b[height<=480]/b".to_string()),
                "yt_360p" => args.push("bv*[height<=360]+ba/b[height<=360]/b".to_string()),
                _ => args.push(format!("{}+bestaudio/best", fid)),
            }
        }
    }

    if let Some(browser) = browser_cookie {
        if !browser.is_empty() {
            args.push("--cookies-from-browser".to_string());
            args.push(browser);
        }
    }

    let sidecar_command = app_handle
        .shell()
        .sidecar("yt-dlp")
        .map_err(|e| format!("Failed to create sidecar command: {}", e))?
        .args(args);

    let output = sidecar_command
        .output()
        .await
        .map_err(|e| format!("Failed to execute yt-dlp: {}", e))?;

    if !output.status.success() {
        let stderr_str = String::from_utf8_lossy(&output.stderr).to_string();

        // Vimeo Fallback: if yt-dlp failed (e.g. "The web client only works when logged-in"),
        // resolve progressive MP4 / HLS directly via player.vimeo.com/video/<id>/config
        if url.contains("vimeo.com") {
            let dummy_sec = vet_url(&url);
            if let Ok(v_info) = fetch_vimeo_info(&url, &dummy_sec).await {
                if let Some(stream_url) = v_info
                    .formats
                    .iter()
                    .find(|f| f.asset_type == "video")
                    .and_then(|f| f.direct_url.clone())
                {
                    let is_hls = stream_url.contains(".m3u8");
                    if is_hls || audio_only || format_id.as_deref() == Some("vimeo_audio") {
                        let mut fb_args = vec![
                            stream_url,
                            "-o".to_string(),
                            output_template,
                            "--no-playlist".to_string(),
                            "--referer".to_string(),
                            "https://vimeo.com/".to_string(),
                        ];
                        fb_args.extend(sidecar_runtime_args());
                        if audio_only || format_id.as_deref() == Some("vimeo_audio") {
                            fb_args.push("-x".to_string());
                            fb_args.push("--audio-format".to_string());
                            fb_args.push("mp3".to_string());
                        }
                        if let Ok(fb_cmd) = app_handle.shell().sidecar("yt-dlp") {
                            if let Ok(fb_out) = fb_cmd.args(fb_args).output().await {
                                if fb_out.status.success() {
                                    return Ok("Download complete! File saved to your Downloads folder.".to_string());
                                }
                            }
                        }
                    } else if let Ok(msg) = download_direct_file(&stream_url, &download_dir).await {
                        return Ok(msg);
                    }
                }
            }
        }

        return Err(format!("yt-dlp failed: {}", stderr_str));
    }

    Ok("Download complete! File saved to your Downloads folder.".to_string())
}

async fn download_direct_file(d_url: &str, download_dir: &str) -> Result<String, String> {
    let mut actual_url = d_url.to_string();
    if actual_url.contains("directUrl=") {
        if let Some(pos) = actual_url.find("directUrl=") {
            let sub = &actual_url[pos + 10..];
            let raw_param = sub.split('&').next().unwrap_or(sub);
            let decoded = url::form_urlencoded::parse(format!("u={}", raw_param).as_bytes())
                .find(|(k, _)| k == "u")
                .map(|(_, v)| v.into_owned())
                .unwrap_or_else(|| raw_param.to_string());
            if decoded.starts_with("http://") || decoded.starts_with("https://") {
                actual_url = decoded;
            }
        }
    }
    if actual_url.starts_with("//") {
        actual_url = format!("https:{}", actual_url);
    }

    let is_instagram = actual_url.contains("instagram.com")
        || actual_url.contains("cdninstagram.com")
        || actual_url.contains("fbcdn.net");

    let is_twitter = actual_url.contains("twitter.com")
        || actual_url.contains("x.com")
        || actual_url.contains("twimg.com");

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client.get(&actual_url);
    if is_instagram {
        req = req
            .header(reqwest::header::REFERER, "https://www.instagram.com/")
            .header(reqwest::header::ORIGIN, "https://www.instagram.com");
    } else if is_twitter {
        req = req
            .header(reqwest::header::REFERER, "https://x.com/")
            .header(reqwest::header::ORIGIN, "https://x.com");
    } else if actual_url.contains("pinimg.com") || actual_url.contains("pinterest.com") {
        req = req
            .header(reqwest::header::REFERER, "https://www.pinterest.com/")
            .header(reqwest::header::ORIGIN, "https://www.pinterest.com");
    } else if actual_url.contains("vimeo.com") || actual_url.contains("vimeocdn.com") {
        req = req
            .header(reqwest::header::REFERER, "https://vimeo.com/")
            .header(reqwest::header::ORIGIN, "https://vimeo.com");
    } else if let Ok(parsed) = url::Url::parse(&actual_url) {
        let origin = parsed.origin().ascii_serialization();
        if origin.starts_with("http") {
            req = req
                .header(reqwest::header::REFERER, format!("{}/", origin))
                .header(reqwest::header::ORIGIN, origin);
        }
    }

    let mut resp = req
        .send()
        .await
        .map_err(|e| format!("Failed to fetch file: {}", e))?;

    if resp.status().as_u16() == 401 || resp.status().as_u16() == 403 {
        // Retry without Referer/Origin for signed CDNs that reject custom origins
        if let Ok(retry_resp) = client.get(&actual_url).send().await {
            if retry_resp.status().is_success() {
                resp = retry_resp;
            }
        }
    }

    if !resp.status().is_success() {
        return Err(format!("HTTP request failed with status: {}", resp.status()));
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    let ext_from_mime = if content_type.contains("image/png") {
        ".png"
    } else if content_type.contains("image/jpeg") || content_type.contains("image/jpg") {
        ".jpg"
    } else if content_type.contains("image/webp") {
        ".webp"
    } else if content_type.contains("image/gif") {
        ".gif"
    } else if content_type.contains("image/avif") {
        ".avif"
    } else if content_type.contains("image/svg") {
        ".svg"
    } else if content_type.contains("video/mp4") {
        ".mp4"
    } else if content_type.contains("video/webm") {
        ".webm"
    } else if content_type.contains("audio/mpeg") || content_type.contains("audio/mp3") {
        ".mp3"
    } else if content_type.contains("audio/mp4") || content_type.contains("audio/x-m4a") {
        ".m4a"
    } else if content_type.contains("application/pdf") {
        ".pdf"
    } else {
        ".bin"
    };

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed to read file bytes: {}", e))?;

    let raw_filename = d_url
        .split('/')
        .last()
        .unwrap_or("screenshot")
        .split('?')
        .next()
        .unwrap_or("screenshot");

    let has_ext = ["png", "jpg", "jpeg", "webp", "gif", "mp4", "mp3", "pdf", "webm", "svg"]
        .iter()
        .any(|ext| raw_filename.to_lowercase().ends_with(ext));

    let clean_filename = if !has_ext || raw_filename.is_empty() || raw_filename.len() > 60 {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let prefix = if ext_from_mime == ".mp4" || ext_from_mime == ".webm" {
            "video"
        } else if ext_from_mime == ".mp3" || ext_from_mime == ".m4a" {
            "audio"
        } else {
            "media"
        };
        format!("{}_{}{}", prefix, ts, ext_from_mime)
    } else {
        raw_filename.to_string()
    };

    let save_path = std::path::Path::new(download_dir).join(&clean_filename);

    let mut file = File::create(&save_path)
        .map_err(|e| format!("Failed to create file at {:?}: {}", save_path, e))?;

    file.write_all(&bytes)
        .map_err(|e| format!("Failed to write file bytes: {}", e))?;

    Ok(format!(
        "Asset successfully downloaded to: {}",
        save_path.display()
    ))
}

#[tauri::command]
pub async fn open_downloads_folder(custom_path: Option<String>) -> Result<(), String> {
    let target_path = match custom_path {
        Some(ref p) if !p.trim().is_empty() => std::path::PathBuf::from(p.trim()),
        _ => dirs::download_dir().ok_or("Could not find download directory")?,
    };

    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        if target_path.is_file() {
            cmd.arg(format!("/select,{}", target_path.display()));
        } else {
            cmd.arg(&target_path);
        }
        cmd.spawn().map_err(|e| format!("Failed to open folder: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if target_path.is_file() {
            cmd.arg("-R").arg(&target_path);
        } else {
            cmd.arg(&target_path);
        }
        cmd.spawn().map_err(|e| format!("Failed to open folder: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        let mut cmd = std::process::Command::new("xdg-open");
        let dir_to_open = if target_path.is_file() {
            target_path.parent().unwrap_or(&target_path)
        } else {
            &target_path
        };
        cmd.arg(dir_to_open);
        cmd.spawn().map_err(|e| format!("Failed to open folder: {}", e))?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_instagram_carousel_and_reel() {
        let report = SecurityReport {
            is_safe: true,
            risk_level: "safe".to_string(),
            domain: "instagram.com".to_string(),
            protocol: "https:".to_string(),
            category: "media_stream".to_string(),
            warnings: vec![],
            file_extension: None,
        };
        let carousel = fetch_instagram_info("https://www.instagram.com/p/DPDnqMwDHV5/?img_index=1", &report)
            .await
            .expect("carousel should extract");
        assert!(carousel.images.len() >= 6, "expected >= 6 carousel slides, got {}", carousel.images.len());

        let reel = fetch_instagram_info("https://www.instagram.com/reel/DR6oQ_-DrJ2/?evlk=MWp2OTJ4ZzczbWlmYQ==", &report)
            .await
            .expect("reel should extract");
        let vid_count = reel.formats.iter().filter(|f| f.asset_type == "video").count();
        assert!(vid_count >= 1, "expected >= 1 video format for reel, got 0");
    }
}


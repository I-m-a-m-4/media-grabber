import { decodeHtmlEntities, unescapeJsonUrl, BROWSER_UA } from './universal-extractor';

export interface SocialFormat {
  format_id: string;
  ext: string;
  resolution: string;
  fps?: number | null;
  vcodec: string;
  acodec: string;
  filesize?: number | null;
  direct_url: string;
  asset_type: 'video' | 'audio' | 'image' | 'screenshot';
  note: string;
}

export interface SocialMediaResult {
  title: string;
  description: string;
  extracted_text: string;
  thumbnail?: string;
  duration: number | null;
  uploader: string;
  site_name: string;
  formats: SocialFormat[];
  images: SocialFormat[];
  age_limit?: number | null;
  tags?: string[];
}

const IG_SHORTCODE_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const IG_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';

const IG_BASE_HEADERS: Record<string, string> = {
  'sec-ch-ua': '"Chromium";v="146", "Not-A.Brand";v="24", "Google Chrome";v="146"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"macOS"',
  'upgrade-insecure-requests': '1',
  'user-agent': IG_CHROME_UA,
  accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'sec-fetch-site': 'none',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-user': '?1',
  'sec-fetch-dest': 'document',
  'accept-language': 'en-US,en;q=0.9',
};

export function instagramShortcodeToMediaId(shortcode: string): string | null {
  if (!shortcode || shortcode.length > 28) return null;
  let id = BigInt(0);
  for (const ch of shortcode) {
    const idx = IG_SHORTCODE_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    id = id * BigInt(64) + BigInt(idx);
  }
  return id.toString();
}

export function extractInstagramShortcode(url: string): {
  shortcode: string | null;
  kind: 'reel' | 'post' | 'tv' | 'profile';
  username: string | null;
} {
  const clean = url.split('?')[0].split('#')[0].replace(/\/+$/, '');
  const match = clean.match(
    /instagram\.com\/(?:[^/]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i
  );
  if (match && match[2]) {
    const rawKind = match[1].toLowerCase();
    const kind =
      rawKind === 'reel' || rawKind === 'reels'
        ? 'reel'
        : rawKind === 'tv'
        ? 'tv'
        : 'post';
    return { shortcode: match[2], kind, username: null };
  }

  const profileMatch = clean.match(/instagram\.com\/@?([A-Za-z0-9._]+)$/i);
  const reserved = new Set([
    'p',
    'reel',
    'reels',
    'tv',
    'stories',
    'explore',
    'accounts',
    'share',
    'direct',
  ]);
  if (profileMatch && profileMatch[1] && !reserved.has(profileMatch[1].toLowerCase())) {
    return { shortcode: null, kind: 'profile', username: profileMatch[1] };
  }

  return { shortcode: null, kind: 'post', username: null };
}

function collectCookies(headers: Headers, jar: Map<string, string>) {
  const anyHeaders = headers as any;
  const setCookies: string[] =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : headers.get('set-cookie')
      ? [headers.get('set-cookie') as string]
      : [];

  for (const raw of setCookies) {
    const pair = raw.split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) {
      jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
}

function serializeCookies(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function pickBestCandidateImage(candidates?: any[]): {
  url: string;
  width?: number;
  height?: number;
} | null {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const valid = candidates.filter((c) => c && typeof c.url === 'string' && c.url.length > 20);
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => {
    const areaA = (Number(a.width) || 0) * (Number(a.height) || 0);
    const areaB = (Number(b.width) || 0) * (Number(b.height) || 0);
    return areaB - areaA;
  });
  return {
    url: unescapeJsonUrl(sorted[0].url),
    width: sorted[0].width,
    height: sorted[0].height,
  };
}

function parseDashBaseUrls(dashXml?: string): { videos: string[]; audios: string[] } {
  const videos: string[] = [];
  const audios: string[] = [];
  if (!dashXml || typeof dashXml !== 'string') return { videos, audios };

  const adaptationRegex = /<AdaptationSet[^>]*>([\s\S]*?)<\/AdaptationSet>/gi;
  let aMatch: RegExpExecArray | null;
  while ((aMatch = adaptationRegex.exec(dashXml)) !== null) {
    const block = aMatch[0];
    const isAudio = /contentType=["']audio["']|mimeType=["']audio\//i.test(block);
    const baseRegex = /<BaseURL[^>]*>([^<]+)<\/BaseURL>/gi;
    let bMatch: RegExpExecArray | null;
    while ((bMatch = baseRegex.exec(block)) !== null) {
      const url = decodeHtmlEntities(bMatch[1].trim());
      if (url.startsWith('http')) {
        if (isAudio) audios.push(url);
        else videos.push(url);
      }
    }
  }
  return { videos, audios };
}

function proxyIfMetaCdn(rawUrl: string): string {
  const clean = unescapeJsonUrl(rawUrl).replace(/^\/\//, 'https://');
  if (clean.includes('cdninstagram.com') || clean.includes('fbcdn.net')) {
    return `/api/download?directUrl=${encodeURIComponent(clean)}`;
  }
  return clean;
}

/**
 * Resolves Instagram short/share redirects (e.g., instagram.com/share/reel/... or instagr.am/...)
 */
async function resolveInstagramUrl(rawUrl: string): Promise<string> {
  if (
    rawUrl.includes('instagr.am') ||
    rawUrl.includes('/share/') ||
    rawUrl.includes('ig.me')
  ) {
    try {
      const res = await fetch(rawUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': IG_CHROME_UA },
        signal: AbortSignal.timeout(6000),
      });
      if (res.url && res.url.includes('instagram.com')) {
        try {
          await res.body?.cancel();
        } catch {}
        return res.url;
      }
    } catch {}
  }
  return rawUrl;
}

/**
 * Primary zero-auth Instagram GraphQL resolver (PolarisLoggedOutDesktopWWWPostRootContentQuery).
 * Works on Vercel serverless & local without yt-dlp or cookies.
 * Handles: Reels, Video Posts, Single Photo Posts, AND Multi-Item Carousels (photo, video, or mixed).
 */
async function fetchInstagramGraphQLMedia(
  shortcode: string,
  canonicalUrl: string
): Promise<SocialMediaResult | null> {
  const mediaId = instagramShortcodeToMediaId(shortcode);
  if (!mediaId) return null;

  try {
    const jar = new Map<string, string>();

    // Step 1: Visit Instagram root to get initial cookies (mid, csrftoken) and LSD token
    const homeRes = await fetch('https://www.instagram.com/', {
      headers: IG_BASE_HEADERS,
      signal: AbortSignal.timeout(7000),
      cache: 'no-store',
    });
    collectCookies(homeRes.headers, jar);
    const homeHtml = await homeRes.text();
    const lsd =
      (homeHtml.match(/"LSD",\[\],\{"token":"([^"]+)"/) ||
        homeHtml.match(/name="lsd"\s+value="([^"]+)"/) ||
        homeHtml.match(/"lsd":"([^"]+)"/) ||
        [])[1] || '';

    // Step 2: Check post ruling to populate full anonymous session cookies (csrftoken, ig_did, ig_nrcb)
    const rulingRes = await fetch(
      `https://www.instagram.com/api/v1/web/get_ruling_for_content/?content_type=MEDIA&target_id=${mediaId}`,
      {
        headers: {
          ...IG_BASE_HEADERS,
          accept: '*/*',
          'x-ig-app-id': '936619743392459',
          'x-asbd-id': '359341',
          'x-ig-www-claim': '0',
          origin: 'https://www.instagram.com',
          cookie: serializeCookies(jar),
        },
        signal: AbortSignal.timeout(6000),
        cache: 'no-store',
      }
    );
    collectCookies(rulingRes.headers, jar);
    const csrf = jar.get('csrftoken') || '';
    if (!csrf) return null;

    // Step 3: Query PolarisLoggedOutDesktopWWWPostRootContentQuery
    const body = new URLSearchParams({
      lsd,
      fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: 'PolarisLoggedOutDesktopWWWPostRootContentQuery',
      server_timestamps: 'true',
      variables: JSON.stringify({ media_id: mediaId }),
      doc_id: '27130156389949648',
    });

    const gqlRes = await fetch('https://www.instagram.com/api/graphql', {
      method: 'POST',
      headers: {
        ...IG_BASE_HEADERS,
        accept: '*/*',
        'content-type': 'application/x-www-form-urlencoded',
        'x-ig-app-id': '936619743392459',
        'x-asbd-id': '359341',
        'x-ig-www-claim': '0',
        origin: 'https://www.instagram.com',
        'x-fb-friendly-name': 'PolarisLoggedOutDesktopWWWPostRootContentQuery',
        'x-csrftoken': csrf,
        'x-fb-lsd': lsd,
        'x-requested-with': 'XMLHttpRequest',
        referer: canonicalUrl,
        cookie: serializeCookies(jar),
      },
      body: body.toString(),
      signal: AbortSignal.timeout(9000),
      cache: 'no-store',
    });

    if (!gqlRes.ok) return null;
    const rawText = await gqlRes.text();
    if (!rawText || rawText.trim().startsWith('<')) return null;

    const firstJsonLine = rawText.replace(/^for\s*\(;;\);/, '').trim().split('\n')[0];
    const parsed = JSON.parse(firstJsonLine);
    const info = parsed?.data?.xig_polaris_media?.if_not_gated_logged_out;
    if (!info || typeof info !== 'object') return null;

    const username = info.user?.username || '';
    const fullName = info.user?.full_name || '';
    const captionText = info.caption?.text || '';
    const uploader = username
      ? `Instagram • ${fullName ? `${fullName} (@${username})` : `@${username}`}`
      : 'Instagram';

    const title = captionText
      ? captionText.length > 90
        ? `${captionText.slice(0, 90)}...`
        : captionText
      : fullName || username
      ? `${fullName || `@${username}`} on Instagram`
      : `Instagram Media (${shortcode})`;

    const formats: SocialFormat[] = [];
    const images: SocialFormat[] = [];
    const seenVideoUrls = new Set<string>();
    const seenImageUrls = new Set<string>();

    const pushVideo = (
      rawUrl: string,
      label: string,
      note: string,
      width?: number,
      height?: number,
      includeAudioExtract = true
    ) => {
      const clean = unescapeJsonUrl(rawUrl).replace(/^\/\//, 'https://');
      if (!clean || clean.length < 30 || seenVideoUrls.has(clean)) return;
      seenVideoUrls.add(clean);

      const dims = width && height ? `${width}x${height}` : '';
      const resLabel = dims ? `${label} (${dims})` : label;
      const vidId = `ig_vid_${formats.length + 1}`;

      formats.push({
        format_id: vidId,
        ext: 'mp4',
        resolution: resLabel,
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: clean,
        asset_type: 'video',
        note,
      });

      if (includeAudioExtract) {
        formats.push({
          format_id: `${vidId}_audio`,
          ext: 'mp3',
          resolution: `Audio Only (MP3) • ${label}`,
          fps: null,
          vcodec: 'none',
          acodec: 'mp3',
          direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&directUrl=${encodeURIComponent(clean)}&audioOnly=true`,
          asset_type: 'audio',
          note: `Extracted Audio (${note})`,
        });
      }
    };

    const pushImage = (rawUrl: string, note: string, width?: number, height?: number) => {
      const clean = unescapeJsonUrl(rawUrl).replace(/^\/\//, 'https://');
      if (!clean || clean.length < 30 || seenImageUrls.has(clean)) return;
      seenImageUrls.add(clean);

      images.push({
        format_id: `ig_img_${images.length + 1}`,
        ext: 'jpg',
        resolution: width && height ? `${width}x${height}` : 'Original HD Image',
        vcodec: 'none',
        acodec: 'none',
        direct_url: proxyIfMetaCdn(clean),
        asset_type: 'image',
        note,
      });
    };

    const extractMediaItem = (item: any, slideIndex?: number) => {
      if (!item || typeof item !== 'object') return;
      const prefix = slideIndex != null ? `Slide ${slideIndex}` : 'Reel / Video';
      const w = Number(item.original_width) || undefined;
      const h = Number(item.original_height) || undefined;

      // 1. Progressive video versions (with audio baked in!)
      const videoVersions = Array.isArray(item.video_versions) ? item.video_versions : [];
      if (videoVersions.length > 0) {
        // Sort by type asc (101 is highest progressive quality) & resolution desc
        const sortedVids = [...videoVersions]
          .filter((v) => v && typeof v.url === 'string')
          .sort((a, b) => {
            const areaA = (Number(a.width) || 0) * (Number(a.height) || 0);
            const areaB = (Number(b.width) || 0) * (Number(b.height) || 0);
            if (areaB !== areaA) return areaB - areaA;
            return (Number(a.type) || 999) - (Number(b.type) || 999);
          });

        // Deduplicate identical URLs (Instagram often repeats the same URL for 101/102/103)
        const uniqueUrls: any[] = [];
        const localSeen = new Set<string>();
        for (const v of sortedVids) {
          const u = unescapeJsonUrl(v.url);
          if (!localSeen.has(u)) {
            localSeen.add(u);
            uniqueUrls.push({ ...v, url: u });
          }
        }

        uniqueUrls.forEach((v, idx) => {
          const qualityTag = idx === 0 ? 'HD Video' : `Video Quality ${idx + 1}`;
          const vw = Number(v.width) || w;
          const vh = Number(v.height) || h;
          pushVideo(
            v.url,
            slideIndex != null ? `${prefix} • ${qualityTag}` : `${qualityTag} (MP4)`,
            slideIndex != null
              ? `Instagram Carousel ${prefix} MP4 (Video + Audio)`
              : `Instagram MP4 Video + Audio`,
            vw,
            vh,
            idx === 0
          );
        });
      } else if (item.video_dash_manifest) {
        // Fallback if only DASH manifest is present
        const dash = parseDashBaseUrls(item.video_dash_manifest);
        if (dash.videos[0]) {
          pushVideo(
            dash.videos[0],
            slideIndex != null ? `${prefix} • DASH Video` : 'DASH HD Video',
            `Instagram DASH Video`,
            w,
            h,
            false
          );
        }
        if (dash.audios[0]) {
          formats.push({
            format_id: `ig_dash_audio_${formats.length + 1}`,
            ext: 'm4a',
            resolution: slideIndex != null ? `${prefix} • Audio Track` : 'Original Audio Track (M4A)',
            fps: null,
            vcodec: 'none',
            acodec: 'aac',
            direct_url: dash.audios[0],
            asset_type: 'audio',
            note: 'Instagram Audio Track',
          });
        }
      }

      // 2. Full-resolution image / video cover poster
      const bestImg = pickBestCandidateImage(item.image_versions2?.candidates);
      if (bestImg) {
        const isVideoSlide = videoVersions.length > 0 || Boolean(item.video_dash_manifest);
        pushImage(
          bestImg.url,
          slideIndex != null
            ? isVideoSlide
              ? `${prefix} Video Cover`
              : `${prefix} Photo`
            : isVideoSlide
            ? 'Reel / Video Cover Poster'
            : 'Original Full-Res Photo',
          bestImg.width || w,
          bestImg.height || h
        );
      } else if (item.display_uri) {
        pushImage(
          item.display_uri,
          slideIndex != null ? `${prefix} Photo` : 'Original Photo',
          w,
          h
        );
      }
    };

    // Carousel (photo, video, or mixed) vs Single Post / Reel
    if (Array.isArray(info.carousel_media) && info.carousel_media.length > 0) {
      info.carousel_media.forEach((slide: any, idx: number) => {
        extractMediaItem(slide, idx + 1);
      });
    } else {
      extractMediaItem(info);
    }

    if (formats.length === 0 && images.length === 0) return null;

    const thumbnail = images[0]?.direct_url || (info.user?.profile_pic_url ? proxyIfMetaCdn(info.user.profile_pic_url) : undefined);

    return {
      title: decodeHtmlEntities(title),
      description: decodeHtmlEntities(captionText || `Instagram media by ${uploader}`),
      extracted_text: decodeHtmlEntities(captionText || `Extracted ${formats.filter((f) => f.asset_type === 'video').length} video(s) and ${images.length} image(s) from Instagram.`),
      thumbnail,
      duration: typeof info.video_duration === 'number' ? info.video_duration : null,
      uploader,
      site_name: 'Instagram',
      formats,
      images,
    };
  } catch (err) {
    console.warn('[Instagram GraphQL] error:', err);
    return null;
  }
}

/**
 * Full Instagram extractor (Reels, Posts, Carousels, IGTV, Share links, Profiles).
 */
export async function extractInstagramMedia(rawUrl: string): Promise<SocialMediaResult | null> {
  const resolvedUrl = await resolveInstagramUrl(rawUrl);
  const { shortcode, kind, username } = extractInstagramShortcode(resolvedUrl);

  // 1. Primary GraphQL path for Reels, Posts, Carousels, TV
  if (shortcode) {
    const canonical = `https://www.instagram.com/${kind === 'reel' ? 'reel' : kind === 'tv' ? 'tv' : 'p'}/${shortcode}/`;
    const gqlResult = await fetchInstagramGraphQLMedia(shortcode, canonical);
    if (gqlResult && (gqlResult.formats.length > 0 || gqlResult.images.length > 0)) {
      return gqlResult;
    }
  }

  // 2. Profile API path
  if (kind === 'profile' && username) {
    try {
      const apiRes = await fetch(
        `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
        {
          headers: {
            'User-Agent': IG_CHROME_UA,
            'X-IG-App-ID': '936619743392459',
            Accept: '*/*',
            Referer: `https://www.instagram.com/${username}/`,
          },
          signal: AbortSignal.timeout(7000),
          cache: 'no-store',
        }
      );

      if (apiRes.ok) {
        const data = await apiRes.json().catch(() => null);
        const user = data?.data?.user;
        if (user) {
          const images: SocialFormat[] = [];
          const formats: SocialFormat[] = [];
          const seen = new Set<string>();

          const avatar = user.profile_pic_url_hd || user.profile_pic_url;
          if (avatar) {
            seen.add(avatar);
            images.push({
              format_id: 'ig_profile_avatar',
              ext: 'jpg',
              resolution: 'Profile Picture HD',
              vcodec: 'none',
              acodec: 'none',
              direct_url: proxyIfMetaCdn(avatar),
              asset_type: 'image',
              note: 'Profile Picture HD',
            });
          }

          const edges = user.edge_owner_to_timeline_media?.edges || [];
          edges.forEach((edge: any, idx: number) => {
            const node = edge?.node;
            if (!node) return;
            const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text || `Post ${idx + 1}`;
            const shortCap = caption.length > 50 ? `${caption.slice(0, 50)}...` : caption;
            const imgUrl = node.display_url || node.thumbnail_src;
            if (imgUrl && !seen.has(imgUrl)) {
              seen.add(imgUrl);
              images.push({
                format_id: `ig_feed_img_${images.length + 1}`,
                ext: 'jpg',
                resolution: node.dimensions ? `${node.dimensions.width}x${node.dimensions.height}` : 'High Res Asset',
                vcodec: 'none',
                acodec: 'none',
                direct_url: proxyIfMetaCdn(imgUrl),
                asset_type: 'image',
                note: shortCap,
              });
            }
            if (node.is_video && node.video_url) {
              formats.push({
                format_id: `ig_feed_vid_${formats.length + 1}`,
                ext: 'mp4',
                resolution: node.dimensions ? `${node.dimensions.width}x${node.dimensions.height}` : 'HD Video',
                fps: 30,
                vcodec: 'h264',
                acodec: 'aac',
                direct_url: node.video_url,
                asset_type: 'video',
                note: shortCap,
              });
            }
          });

          if (images.length > 0 || formats.length > 0) {
            return {
              title: user.full_name ? `${user.full_name} (@${username})` : `@${username} Instagram`,
              description: user.biography || `Instagram account @${username}`,
              extracted_text: user.biography || `Extracted ${formats.length} video(s) and ${images.length} image(s) from @${username}.`,
              thumbnail: images[0]?.direct_url,
              duration: null,
              uploader: `Instagram • @${username}`,
              site_name: 'Instagram',
              formats,
              images,
            };
          }
        }
      }
    } catch {}
  }

  // 3. Hardened Embed HTML Fallback (properly separates MP4 videos from images!)
  const fetchUrls = shortcode
    ? [
        `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
        `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
        `https://www.instagram.com/p/${shortcode}/`,
      ]
    : username
    ? [`https://www.instagram.com/${username}/embed/`, `https://www.instagram.com/${username}/`]
    : [resolvedUrl];

  let title = shortcode
    ? `Instagram ${kind === 'reel' ? 'Reel' : 'Post'} (${shortcode})`
    : username
    ? `@${username} Instagram Profile`
    : 'Instagram Media';
  let description = '';
  const formats: SocialFormat[] = [];
  const images: SocialFormat[] = [];
  const seen = new Set<string>();

  for (const fUrl of fetchUrls) {
    try {
      const res = await fetch(fUrl, {
        headers: {
          'User-Agent': IG_CHROME_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(7000),
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const html = await res.text();

      const ogTitle =
        html.match(/<meta\s+(?:property|name)="og:title"\s+content="([^"]+)"/i)?.[1] ||
        html.match(/<meta\s+content="([^"]+)"\s+(?:property|name)="og:title"/i)?.[1];
      if (ogTitle && (title.startsWith('Instagram ') || title.startsWith('@'))) {
        title = decodeHtmlEntities(ogTitle);
      }

      const ogDesc =
        html.match(/<meta\s+(?:property|name)="og:description"\s+content="([^"]+)"/i)?.[1] ||
        html.match(/<meta\s+content="([^"]+)"\s+(?:property|name)="og:description"/i)?.[1];
      if (ogDesc && !description) {
        description = decodeHtmlEntities(ogDesc);
      }

      // Extract video URLs first (JSON video_url or <video src> or .mp4 CDN links)
      const videoMatches = [
        ...Array.from(html.matchAll(/"video_url"\s*:\s*"([^"]+)"/gi)).map((m) => m[1]),
        ...Array.from(html.matchAll(/<video[^>]+src=["']([^"']+)["']/gi)).map((m) => m[1]),
        ...Array.from(
          html.matchAll(/https?:\\?\/\\?\/[^\s"'\\<>]*(?:scontent|fbcdn)[^\s"'\\<>]*\.mp4[^\s"'\\<>]*/gi)
        ).map((m) => m[0]),
      ];

      for (const rawVid of videoMatches) {
        const cleanVid = unescapeJsonUrl(rawVid).replace(/^\/\//, 'https://');
        if (cleanVid.length < 35 || seen.has(cleanVid)) continue;
        seen.add(cleanVid);
        const vidId = `ig_vid_${formats.length + 1}`;
        formats.push({
          format_id: vidId,
          ext: 'mp4',
          resolution: 'HD Video (MP4)',
          fps: 30,
          vcodec: 'h264',
          acodec: 'aac',
          direct_url: cleanVid,
          asset_type: 'video',
          note: 'Instagram MP4 Video',
        });
        formats.push({
          format_id: `${vidId}_audio`,
          ext: 'mp3',
          resolution: 'Audio Only (Extract MP3)',
          fps: null,
          vcodec: 'none',
          acodec: 'mp3',
          direct_url: `/api/download?url=${encodeURIComponent(resolvedUrl)}&directUrl=${encodeURIComponent(cleanVid)}&audioOnly=true`,
          asset_type: 'audio',
          note: 'Extracted Audio Track (MP3)',
        });
      }

      // Extract image URLs (excluding .mp4, static assets, and tiny 150x150 avatars)
      const ogImg =
        html.match(/<meta\s+(?:property|name)="og:image"\s+content="([^"]+)"/i)?.[1] ||
        html.match(/<meta\s+content="([^"]+)"\s+(?:property|name)="og:image"/i)?.[1];
      const cdnImgMatches = [
        ...(ogImg ? [ogImg] : []),
        ...Array.from(
          html.matchAll(/https?:\\?\/\\?\/[^\s"'\\<>]*(?:scontent|fbcdn)[^\s"'\\<>]*/gi)
        ).map((m) => m[0]),
      ];

      for (const rawImg of cdnImgMatches) {
        const cleanImg = unescapeJsonUrl(rawImg).replace(/^\/\//, 'https://');
        if (
          cleanImg.length < 40 ||
          seen.has(cleanImg) ||
          cleanImg.includes('.mp4') ||
          cleanImg.includes('rsrc.php') ||
          cleanImg.includes('/rsrc/') ||
          cleanImg.includes('static.cdninstagram.com') ||
          cleanImg.includes('s150x150')
        ) {
          continue;
        }
        seen.add(cleanImg);
        images.push({
          format_id: `ig_img_${images.length + 1}`,
          ext: 'jpg',
          resolution: 'High Res Asset',
          vcodec: 'none',
          acodec: 'none',
          direct_url: proxyIfMetaCdn(cleanImg),
          asset_type: 'image',
          note: `Instagram Post Media ${images.length + 1}`,
        });
      }

      if (formats.length > 0) break;
    } catch {}
  }

  if (formats.length > 0 || images.length > 0) {
    return {
      title,
      description: description || title,
      extracted_text: description || title,
      thumbnail: images[0]?.direct_url,
      duration: null,
      uploader: username ? `Instagram • @${username}` : 'Instagram',
      site_name: 'Instagram',
      formats,
      images,
    };
  }

  return null;
}

/**
 * Upgraded TikTok extractor: supports HD no-watermark video (hdplay), standard play,
 * original audio MP3, AND multi-photo TikTok Slideshow/Carousels (d.images)!
 */
export async function extractTikTokMedia(targetUrl: string): Promise<SocialMediaResult | null> {
  try {
    const apiReqUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(targetUrl)}&hd=1`;
    const res = await fetch(apiReqUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    }).catch(() => null);

    if (!res || !res.ok) return null;
    const data = await res.json().catch(() => null);
    const d = data?.data;
    if (!d) return null;

    const fixUrl = (u?: string) => (u ? (u.startsWith('//') ? `https:${u}` : u) : '');
    const title = d.title || 'TikTok Media';
    const uploader = d.author?.nickname || d.author?.unique_id || 'TikTok Creator';
    const thumbnail = fixUrl(d.origin_cover || d.cover || d.dynamic_cover) || undefined;

    const formats: SocialFormat[] = [];
    const seen = new Set<string>();

    if (d.hdplay) {
      const hdPlay = fixUrl(d.hdplay);
      if (hdPlay && !seen.has(hdPlay)) {
        seen.add(hdPlay);
        formats.push({
          format_id: 'tiktok_full_hd_no_watermark',
          ext: 'mp4',
          resolution: '1080p Full HD (No Watermark)',
          fps: 30,
          vcodec: 'h264',
          acodec: 'aac',
          filesize: d.hd_size || null,
          direct_url: hdPlay,
          asset_type: 'video',
          note: 'Full HD MP4 Video without Watermark',
        });
      }
    }

    if (d.play) {
      const directPlay = fixUrl(d.play);
      if (directPlay && !seen.has(directPlay)) {
        seen.add(directPlay);
        formats.push({
          format_id: 'tiktok_hd_no_watermark',
          ext: 'mp4',
          resolution: 'HD Video (No Watermark)',
          fps: 30,
          vcodec: 'h264',
          acodec: 'aac',
          filesize: d.size || null,
          direct_url: directPlay,
          asset_type: 'video',
          note: 'High-Res MP4 Video without Watermark',
        });
      }
    }

    if (d.wmplay) {
      const wmPlay = fixUrl(d.wmplay);
      if (wmPlay && !seen.has(wmPlay)) {
        seen.add(wmPlay);
        formats.push({
          format_id: 'tiktok_wm_video',
          ext: 'mp4',
          resolution: 'Standard Video (With Watermark)',
          fps: 30,
          vcodec: 'h264',
          acodec: 'aac',
          filesize: d.wm_size || null,
          direct_url: wmPlay,
          asset_type: 'video',
          note: 'Original TikTok Video',
        });
      }
    }

    if (d.music) {
      const musicPlay = fixUrl(d.music);
      if (musicPlay) {
        formats.push({
          format_id: 'tiktok_music_mp3',
          ext: 'mp3',
          resolution: 'Audio Only (Extract MP3)',
          fps: null,
          vcodec: 'none',
          acodec: 'mp3',
          direct_url: musicPlay,
          asset_type: 'audio',
          note: d.music_info?.title ? `Audio: ${d.music_info.title}` : 'Original Audio Track MP3',
        });
      }
    }

    const images: SocialFormat[] = [];
    const seenImgs = new Set<string>();

    // TikTok Photo Mode / Slideshow Carousels!
    if (Array.isArray(d.images) && d.images.length > 0) {
      d.images.forEach((rawImg: string, idx: number) => {
        const imgUrl = fixUrl(rawImg);
        if (imgUrl && !seenImgs.has(imgUrl)) {
          seenImgs.add(imgUrl);
          images.push({
            format_id: `tiktok_slide_${idx + 1}`,
            ext: 'jpg',
            resolution: 'Original HD Slide',
            vcodec: 'none',
            acodec: 'none',
            direct_url: imgUrl,
            asset_type: 'image',
            note: `TikTok Carousel Slide ${idx + 1}`,
          });
        }
      });
    }

    if (thumbnail && !seenImgs.has(thumbnail)) {
      seenImgs.add(thumbnail);
      images.push({
        format_id: 'tiktok_cover_img',
        ext: 'jpg',
        resolution: 'Original Cover Image',
        vcodec: 'none',
        acodec: 'none',
        direct_url: thumbnail,
        asset_type: 'image',
        note: 'TikTok Video Poster Thumbnail',
      });
    }

    if (formats.length === 0 && images.length === 0) return null;

    return {
      title,
      description: title,
      extracted_text: title,
      thumbnail: thumbnail || images[0]?.direct_url,
      duration: d.duration || null,
      uploader: `TikTok • ${uploader}`,
      site_name: 'TikTok',
      formats,
      images,
    };
  } catch (err) {
    console.warn('[TikTok Extractor] error:', err);
    return null;
  }
}

/**
 * Reddit extractor (works serverless on Vercel): handles v.redd.it videos,
 * multi-image galleries/carousels, crossposts, and direct image posts.
 */
export async function extractRedditMedia(targetUrl: string): Promise<SocialMediaResult | null> {
  try {
    let resolvedUrl = targetUrl;
    if (
      targetUrl.includes('/s/') ||
      targetUrl.includes('redd.it/') ||
      !targetUrl.includes('/comments/')
    ) {
      const r = await fetch(targetUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(6000),
      }).catch(() => null);
      if (r?.url) {
        resolvedUrl = r.url;
        try {
          await r.body?.cancel();
        } catch {}
      }
    }

    const cleanBase = resolvedUrl.split('?')[0].replace(/\/+$/, '');
    const jsonUrl = `${cleanBase}.json?raw_json=1`;

    const res = await fetch(jsonUrl, {
      headers: {
        'User-Agent': 'MediaGrabber/1.0 (Universal Media Downloader)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    }).catch(() => null);

    if (!res || !res.ok) return null;
    const data = await res.json().catch(() => null);
    const post = Array.isArray(data)
      ? data[0]?.data?.children?.[0]?.data
      : data?.data?.children?.[0]?.data;
    if (!post) return null;

    const sourcePost = post.crosspost_parent_list?.[0] || post;
    const formats: SocialFormat[] = [];
    const images: SocialFormat[] = [];
    const seen = new Set<string>();

    // 1. Reddit Video (v.redd.it)
    const rVid =
      sourcePost.secure_media?.reddit_video ||
      sourcePost.media?.reddit_video ||
      sourcePost.preview?.reddit_video_preview;
    if (rVid) {
      if (rVid.fallback_url) {
        const mp4 = decodeHtmlEntities(String(rVid.fallback_url));
        const resLabel =
          rVid.width && rVid.height ? `${rVid.height}p (${rVid.width}x${rVid.height})` : 'HD Video';
        formats.push({
          format_id: 'reddit_video_mp4',
          ext: 'mp4',
          resolution: resLabel,
          fps: 30,
          vcodec: 'h264',
          acodec: rVid.has_audio === false ? 'none' : 'aac',
          direct_url: mp4,
          asset_type: 'video',
          note: 'Reddit Video Stream (MP4)',
        });
      }
      if (rVid.hls_url) {
        formats.push({
          format_id: 'reddit_video_hls',
          ext: 'mp4',
          resolution: 'HLS Combined (Video + Audio)',
          fps: 30,
          vcodec: 'h264',
          acodec: 'aac',
          direct_url: decodeHtmlEntities(String(rVid.hls_url)),
          asset_type: 'video',
          note: 'Reddit Adaptive Video + Audio Stream',
        });
      }
    }

    // 2. Reddit Multi-Image Galleries / Carousels
    if (sourcePost.gallery_data?.items && sourcePost.media_metadata) {
      sourcePost.gallery_data.items.forEach((item: any, idx: number) => {
        const meta = sourcePost.media_metadata[item.media_id];
        const imgUrl = meta?.s?.u || meta?.s?.gif || meta?.s?.mp4;
        if (!imgUrl) return;
        const clean = decodeHtmlEntities(String(imgUrl));
        if (seen.has(clean)) return;
        seen.add(clean);
        if (meta?.s?.mp4) {
          formats.push({
            format_id: `reddit_gallery_vid_${idx + 1}`,
            ext: 'mp4',
            resolution: meta.s.x && meta.s.y ? `${meta.s.x}x${meta.s.y}` : 'Gallery Video',
            fps: 30,
            vcodec: 'h264',
            acodec: 'none',
            direct_url: clean,
            asset_type: 'video',
            note: `Reddit Gallery Slide ${idx + 1}`,
          });
        } else {
          images.push({
            format_id: `reddit_gallery_img_${idx + 1}`,
            ext: clean.includes('.gif') ? 'gif' : clean.includes('.png') ? 'png' : 'jpg',
            resolution: meta?.s?.x && meta?.s?.y ? `${meta.s.x}x${meta.s.y}` : 'Full-Res Photo',
            vcodec: 'none',
            acodec: 'none',
            direct_url: clean,
            asset_type: 'image',
            note: `Reddit Gallery Slide ${idx + 1}`,
          });
        }
      });
    }

    // 3. Direct image / preview image
    const destUrl = sourcePost.url_overridden_by_dest || sourcePost.url || '';
    if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(destUrl) && !seen.has(destUrl)) {
      seen.add(destUrl);
      images.push({
        format_id: 'reddit_direct_img',
        ext: destUrl.match(/\.(jpe?g|png|webp|gif)/i)?.[1]?.toLowerCase() || 'jpg',
        resolution: 'Original Resolution',
        vcodec: 'none',
        acodec: 'none',
        direct_url: decodeHtmlEntities(destUrl),
        asset_type: 'image',
        note: 'Reddit Original Image',
      });
    }

    const previewImg = sourcePost.preview?.images?.[0]?.source?.url;
    if (previewImg) {
      const cleanPrev = decodeHtmlEntities(String(previewImg));
      if (!seen.has(cleanPrev)) {
        seen.add(cleanPrev);
        images.push({
          format_id: 'reddit_preview_img',
          ext: 'jpg',
          resolution: 'Post Preview / Thumbnail',
          vcodec: 'none',
          acodec: 'none',
          direct_url: cleanPrev,
          asset_type: 'image',
          note: 'Reddit Post Thumbnail',
        });
      }
    }

    if (formats.length === 0 && images.length === 0) return null;

    return {
      title: decodeHtmlEntities(post.title || 'Reddit Post'),
      description: decodeHtmlEntities(post.selftext || post.title || ''),
      extracted_text: decodeHtmlEntities(post.selftext || post.title || ''),
      thumbnail: images[0]?.direct_url,
      duration: rVid?.duration || null,
      uploader: post.subreddit_name_prefixed
        ? `Reddit • ${post.subreddit_name_prefixed} (u/${post.author || 'user'})`
        : `Reddit • u/${post.author || 'user'}`,
      site_name: 'Reddit',
      formats,
      images,
      age_limit: post.over_18 ? 18 : 0,
    };
  } catch (err) {
    console.warn('[Reddit Extractor] error:', err);
    return null;
  }
}

/**
 * Pinterest extractor (works serverless on Vercel): handles pin.it short links,
 * Video Pins (MP4/HLS), Idea Pins / Carousels, and full-res Original Image Pins.
 */
export async function extractPinterestMedia(targetUrl: string): Promise<SocialMediaResult | null> {
  try {
    const res = await fetch(targetUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(9000),
      cache: 'no-store',
    }).catch(() => null);

    if (!res || !res.ok) return null;
    const html = await res.text();
    const finalUrl = res.url || targetUrl;

    const formats: SocialFormat[] = [];
    const images: SocialFormat[] = [];
    const seenVids = new Set<string>();
    const seenImgs = new Set<string>();

    const addVid = (rawUrl: string, label: string, note: string) => {
      const clean = unescapeJsonUrl(rawUrl).replace(/^\/\//, 'https://');
      if (!clean || seenVids.has(clean)) return;
      seenVids.add(clean);
      const isHls = clean.includes('.m3u8');
      const vidId = `pin_vid_${formats.length + 1}`;
      formats.push({
        format_id: vidId,
        ext: 'mp4',
        resolution: isHls ? `${label} (HLS)` : label,
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: clean,
        asset_type: 'video',
        note,
      });
      if (!isHls) {
        formats.push({
          format_id: `${vidId}_audio`,
          ext: 'mp3',
          resolution: `Audio Only (MP3) • ${label}`,
          fps: null,
          vcodec: 'none',
          acodec: 'mp3',
          direct_url: `/api/download?url=${encodeURIComponent(finalUrl)}&directUrl=${encodeURIComponent(clean)}&audioOnly=true`,
          asset_type: 'audio',
          note: `Extracted Audio (${note})`,
        });
      }
    };

    const addImg = (rawUrl: string, note: string, resolution = 'Original Resolution') => {
      const clean = unescapeJsonUrl(rawUrl).replace(/^\/\//, 'https://');
      if (!clean || seenImgs.has(clean) || clean.includes('/75x75') || clean.includes('/60x60')) return;
      seenImgs.add(clean);
      images.push({
        format_id: `pin_img_${images.length + 1}`,
        ext: clean.match(/\.(png|webp|gif|jpe?g)/i)?.[1]?.toLowerCase() || 'jpg',
        resolution,
        vcodec: 'none',
        acodec: 'none',
        direct_url: clean,
        asset_type: 'image',
        note,
      });
    };

    // Extract Pinterest video MP4 & HLS URLs (v1.pinimg.com / v.pinimg.com)
    const pinMp4Matches = html.match(/https?:\\?\/\\?\/v\d*\.pinimg\.com\/videos\/[^\s"'\\<>]+\.mp4/gi) || [];
    pinMp4Matches.forEach((u, idx) => {
      addVid(u, idx === 0 ? 'HD Video (MP4)' : `Video Stream ${idx + 1}`, 'Pinterest Video Pin (MP4)');
    });
    const pinHlsMatches = html.match(/https?:\\?\/\\?\/v\d*\.pinimg\.com\/videos\/[^\s"'\\<>]+\.m3u8/gi) || [];
    pinHlsMatches.slice(0, 3).forEach((u) => {
      addVid(u, 'Adaptive HD Video', 'Pinterest HLS Video Stream');
    });

    // Extract high-res original images (i.pinimg.com/originals/...)
    const origImgMatches = html.match(/https?:\\?\/\\?\/i\.pinimg\.com\/originals\/[^\s"'\\<>]+\.(?:jpg|jpeg|png|webp|gif)/gi) || [];
    origImgMatches.slice(0, 20).forEach((u, idx) => {
      addImg(u, idx === 0 ? 'Pinterest Original Full-Res Image' : `Pinterest Slide / Image ${idx + 1}`, 'Original HD');
    });

    // Fallback to 736x if no originals found
    if (images.length === 0) {
      const medImgMatches = html.match(/https?:\\?\/\\?\/i\.pinimg\.com\/736x\/[^\s"'\\<>]+\.(?:jpg|jpeg|png|webp|gif)/gi) || [];
      medImgMatches.slice(0, 10).forEach((u, idx) => {
        addImg(u, `Pinterest Image ${idx + 1}`, '736px High Res');
      });
    }

    if (formats.length === 0 && images.length === 0) return null;

    const ogTitle =
      html.match(/<meta\s+(?:property|name)="og:title"\s+content="([^"]+)"/i)?.[1] ||
      html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ||
      'Pinterest Pin';
    const ogDesc =
      html.match(/<meta\s+(?:property|name)="og:description"\s+content="([^"]+)"/i)?.[1] || '';

    return {
      title: decodeHtmlEntities(ogTitle),
      description: decodeHtmlEntities(ogDesc || ogTitle),
      extracted_text: decodeHtmlEntities(ogDesc || ogTitle),
      thumbnail: images[0]?.direct_url,
      duration: null,
      uploader: 'Pinterest',
      site_name: 'Pinterest',
      formats,
      images,
    };
  } catch (err) {
    console.warn('[Pinterest Extractor] error:', err);
    return null;
  }
}

/**
 * Facebook Reels / Watch / Video direct HTML extractor (works serverless on Vercel).
 */
export async function extractFacebookMedia(targetUrl: string): Promise<SocialMediaResult | null> {
  try {
    const res = await fetch(targetUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent': IG_CHROME_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
      },
      signal: AbortSignal.timeout(9000),
      cache: 'no-store',
    }).catch(() => null);

    if (!res || !res.ok) return null;
    const html = await res.text();
    const finalUrl = res.url || targetUrl;

    const formats: SocialFormat[] = [];
    const images: SocialFormat[] = [];
    const seen = new Set<string>();

    const addFbVid = (raw: string, label: string, note: string) => {
      const clean = unescapeJsonUrl(raw).replace(/^\/\//, 'https://');
      if (!clean || !clean.startsWith('http') || seen.has(clean)) return;
      seen.add(clean);
      const vidId = `fb_vid_${formats.length + 1}`;
      formats.push({
        format_id: vidId,
        ext: 'mp4',
        resolution: label,
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: clean,
        asset_type: 'video',
        note,
      });
      if (formats.length === 1) {
        formats.push({
          format_id: `${vidId}_audio`,
          ext: 'mp3',
          resolution: 'Audio Only (Extract MP3)',
          fps: null,
          vcodec: 'none',
          acodec: 'mp3',
          direct_url: `/api/download?url=${encodeURIComponent(finalUrl)}&directUrl=${encodeURIComponent(clean)}&audioOnly=true`,
          asset_type: 'audio',
          note: 'Extracted Audio Track (MP3)',
        });
      }
    };

    const hdKeys = ['browser_native_hd_url', 'playable_url_quality_hd'];
    const sdKeys = ['browser_native_sd_url', 'playable_url'];

    for (const k of hdKeys) {
      for (const m of html.matchAll(new RegExp(`"${k}"\\s*:\\s*"([^"]+)"`, 'gi'))) {
        if (m[1]) addFbVid(m[1], 'HD Video (MP4)', 'Facebook HD MP4 Video');
      }
    }
    for (const k of sdKeys) {
      for (const m of html.matchAll(new RegExp(`"${k}"\\s*:\\s*"([^"]+)"`, 'gi'))) {
        if (m[1]) addFbVid(m[1], 'SD Video (MP4)', 'Facebook Standard MP4 Video');
      }
    }

    const ogImg =
      html.match(/<meta\s+(?:property|name)="og:image"\s+content="([^"]+)"/i)?.[1] ||
      html.match(/<meta\s+content="([^"]+)"\s+(?:property|name)="og:image"/i)?.[1];
    if (ogImg) {
      const cleanImg = decodeHtmlEntities(ogImg);
      images.push({
        format_id: 'fb_thumb',
        ext: 'jpg',
        resolution: 'Video Poster / Image',
        vcodec: 'none',
        acodec: 'none',
        direct_url: proxyIfMetaCdn(cleanImg),
        asset_type: 'image',
        note: 'Facebook Media Cover',
      });
    }

    if (formats.length === 0) return null;

    const ogTitle =
      html.match(/<meta\s+(?:property|name)="og:title"\s+content="([^"]+)"/i)?.[1] ||
      html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ||
      'Facebook Video';

    return {
      title: decodeHtmlEntities(ogTitle),
      description: decodeHtmlEntities(ogTitle),
      extracted_text: decodeHtmlEntities(ogTitle),
      thumbnail: images[0]?.direct_url,
      duration: null,
      uploader: 'Facebook',
      site_name: 'Facebook',
      formats,
      images,
    };
  } catch (err) {
    console.warn('[Facebook Extractor] error:', err);
    return null;
  }
}

/**
 * Bluesky public ATProto extractor: extracts multi-image carousels AND HLS videos with zero auth.
 */
export async function extractBlueskyMedia(targetUrl: string): Promise<SocialMediaResult | null> {
  try {
    const match = targetUrl.match(/bsky\.app\/profile\/([^/]+)\/post\/([^/?#]+)/i);
    if (!match) return null;
    const [, handle, rkey] = match;

    // Resolve handle -> DID if needed
    let did = handle;
    if (!handle.startsWith('did:')) {
      const didRes = await fetch(
        `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
        { signal: AbortSignal.timeout(5000) }
      ).catch(() => null);
      const didData = didRes?.ok ? await didRes.json().catch(() => null) : null;
      if (didData?.did) did = didData.did;
    }

    const atUri = `at://${did}/app.bsky.feed.post/${rkey}`;
    const threadRes = await fetch(
      `https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(atUri)}&depth=0`,
      { signal: AbortSignal.timeout(7000) }
    ).catch(() => null);
    if (!threadRes || !threadRes.ok) return null;

    const thread = await threadRes.json().catch(() => null);
    const post = thread?.thread?.post;
    if (!post) return null;

    const formats: SocialFormat[] = [];
    const images: SocialFormat[] = [];

    const embed = post.embed;
    const mediaEmbed = embed?.media || embed;

    if (mediaEmbed?.playlist) {
      formats.push({
        format_id: 'bsky_video_hls',
        ext: 'mp4',
        resolution: 'HD Video (HLS)',
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: mediaEmbed.playlist,
        asset_type: 'video',
        note: 'Bluesky Video Stream',
      });
      if (mediaEmbed.thumbnail) {
        images.push({
          format_id: 'bsky_vid_thumb',
          ext: 'jpg',
          resolution: 'Video Poster',
          vcodec: 'none',
          acodec: 'none',
          direct_url: mediaEmbed.thumbnail,
          asset_type: 'image',
          note: 'Bluesky Video Thumbnail',
        });
      }
    }

    if (Array.isArray(mediaEmbed?.images)) {
      mediaEmbed.images.forEach((img: any, idx: number) => {
        const u = img.fullsize || img.thumb;
        if (!u) return;
        images.push({
          format_id: `bsky_img_${idx + 1}`,
          ext: 'jpg',
          resolution: img.aspectRatio
            ? `${img.aspectRatio.width}x${img.aspectRatio.height}`
            : 'Full-Res Photo',
          vcodec: 'none',
          acodec: 'none',
          direct_url: u,
          asset_type: 'image',
          note: img.alt ? img.alt.slice(0, 60) : `Bluesky Photo ${idx + 1}`,
        });
      });
    }

    if (formats.length === 0 && images.length === 0) return null;

    const text = post.record?.text || '';
    const author = post.author?.displayName
      ? `${post.author.displayName} (@${post.author.handle})`
      : `@${post.author?.handle || handle}`;

    return {
      title: text ? (text.length > 90 ? `${text.slice(0, 90)}...` : text) : `Post by ${author}`,
      description: text,
      extracted_text: text,
      thumbnail: images[0]?.direct_url || post.author?.avatar,
      duration: null,
      uploader: `Bluesky • ${author}`,
      site_name: 'Bluesky',
      formats,
      images,
    };
  } catch (err) {
    console.warn('[Bluesky Extractor] error:', err);
    return null;
  }
}

/**
 * Vimeo progressive MP4 + HLS extractor (works serverless on Vercel).
 */
export async function extractVimeoMedia(targetUrl: string): Promise<SocialMediaResult | null> {
  try {
    const idMatch = targetUrl.match(/vimeo\.com\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d+)/i);
    if (!idMatch?.[1]) return null;
    const videoId = idMatch[1];

    const cfgRes = await fetch(`https://player.vimeo.com/video/${videoId}/config`, {
      headers: {
        'User-Agent': BROWSER_UA,
        Referer: 'https://vimeo.com/',
      },
      signal: AbortSignal.timeout(7000),
      cache: 'no-store',
    }).catch(() => null);

    if (!cfgRes || !cfgRes.ok) return null;
    const cfg = await cfgRes.json().catch(() => null);
    const video = cfg?.video;
    const files = cfg?.request?.files;
    if (!video || !files) return null;

    const formats: SocialFormat[] = [];
    const progressive = Array.isArray(files.progressive) ? [...files.progressive] : [];
    progressive.sort((a: any, b: any) => (b.height || 0) - (a.height || 0));

    progressive.forEach((p: any, idx: number) => {
      if (!p.url) return;
      formats.push({
        format_id: `vimeo_mp4_${idx + 1}`,
        ext: 'mp4',
        resolution: p.quality || (p.height ? `${p.height}p` : 'HD Video'),
        fps: p.fps || 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: p.url,
        asset_type: 'video',
        note: `Vimeo Progressive MP4 (${p.width || ''}x${p.height || ''})`,
      });
    });

    if (formats.length === 0 && files.hls?.cdns) {
      const firstCdn: any = Object.values(files.hls.cdns)[0];
      if (firstCdn?.url) {
        formats.push({
          format_id: 'vimeo_hls_1',
          ext: 'mp4',
          resolution: 'HLS Adaptive HD',
          fps: 30,
          vcodec: 'h264',
          acodec: 'aac',
          direct_url: firstCdn.url,
          asset_type: 'video',
          note: 'Vimeo HLS Video Stream',
        });
      }
    }

    const images: SocialFormat[] = [];
    const thumb = video.thumbs?.['1280'] || video.thumbs?.['960'] || video.thumbs?.base;
    if (thumb) {
      images.push({
        format_id: 'vimeo_thumb',
        ext: 'jpg',
        resolution: 'High Res Thumbnail',
        vcodec: 'none',
        acodec: 'none',
        direct_url: thumb,
        asset_type: 'image',
        note: 'Vimeo Video Cover',
      });
    }

    if (formats.length === 0 && images.length === 0) return null;

    return {
      title: video.title || `Vimeo Video (${videoId})`,
      description: video.title || '',
      extracted_text: video.title || '',
      thumbnail: thumb,
      duration: video.duration || null,
      uploader: video.owner?.name ? `Vimeo • ${video.owner.name}` : 'Vimeo',
      site_name: 'Vimeo',
      formats,
      images,
    };
  } catch (err) {
    console.warn('[Vimeo Extractor] error:', err);
    return null;
  }
}


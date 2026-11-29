import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  probeDirectMedia,
  fetchUniversalPage,
  extractUniversalFromHtml,
  extFromContentType,
  decodeHtmlEntities,
} from '@/lib/universal-extractor';
import {
  extractInstagramMedia,
  extractTikTokMedia,
  extractRedditMedia,
  extractPinterestMedia,
  extractFacebookMedia,
  extractBlueskyMedia,
  extractVimeoMedia,
} from '@/lib/social-extractors';
import { checkUrlSafety, checkMetadataSafety } from '@/lib/content-guard';

const execFileAsync = promisify(execFile);

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function botWallMessage(pageUrl: string): string {
  let host = '';
  try {
    host = new URL(pageUrl).hostname;
  } catch (e) {}
  if (host.includes('linkedin.com')) {
    return 'LinkedIn blocks automated requests (Cloudflare). Open the page in your browser, right-click the logo or cover image, choose "Copy image address" and paste that URL here.';
  }
  if (host.includes('instagram.com')) {
    return 'Instagram blocks automated requests for this page. Open the post in your browser, copy the image or video address and paste it here.';
  }
  return 'This site blocks automated access with bot protection. Open it in your browser, copy the direct image or video address and paste that URL here.';
}

function makeAbsoluteUrl(relativeUrl: string, baseUrl: string): string {
  if (!relativeUrl) return '';
  const decoded = decodeHtmlEntities(relativeUrl.trim());
  if (decoded.startsWith('data:') || decoded.startsWith('blob:') || decoded.includes('iVBORw0KGgo')) {
    return '';
  }
  if (decoded.startsWith('http://') || decoded.startsWith('https://') || decoded.startsWith('//')) {
    return decoded.startsWith('//') ? `https:${decoded}` : decoded;
  }
  try {
    return new URL(decoded, baseUrl).href;
  } catch (e) {
    return decoded;
  }
}



function extractYouTubeVideoId(targetUrl: string): string | null {
  if (!targetUrl) return null;
  const patterns = [
    /(?:youtu\.be\/|v\/|u\/\w\/|embed\/|shorts\/|live\/|watch\?v=|watch\?.+&v=)([\w-]{11})/i,
    /youtube\.com\/clip\/([\w-]+)/i,
    /^([\w-]{11})$/,
  ];
  for (const pattern of patterns) {
    const match = targetUrl.match(pattern);
    if (match && match[1]) return match[1];
  }
  return null;
}

// Dedicated YouTube Fallback Resolver (Works zero-auth on any cloud host/serverless environment)
async function getYouTubeFallbackInfo(targetUrl: string) {
  try {
    const videoId = extractYouTubeVideoId(targetUrl);
    if (!videoId) return null;

    let title = 'YouTube Video';
    let uploader = 'YouTube Creator';
    let description = '';

    // 1. Official YouTube oEmbed API (Zero credentials needed, fast, resilient on cloud/Vercel)
    try {
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': 'application/json',
          },
          signal: AbortSignal.timeout(5000),
          cache: 'no-store',
        }
      );
      if (oembedRes.ok) {
        const oembedData = await oembedRes.json().catch(() => null);
        if (oembedData) {
          if (oembedData.title) title = oembedData.title;
          if (oembedData.author_name) uploader = `${oembedData.author_name} (YouTube)`;
        }
      }
    } catch (e) {
      console.warn('[YouTube Fallback] oEmbed error:', e);
    }

    // 2. High-Res Thumbnail Assets (Google CDN i.ytimg.com direct assets)
    const images: any[] = [
      {
        format_id: 'yt_thumb_maxres',
        ext: 'jpg',
        resolution: '1280x720 (MaxRes HD)',
        vcodec: 'none',
        acodec: 'none',
        direct_url: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
        asset_type: 'image',
        note: 'HD Video Poster Thumbnail (1080p/720p)',
      },
      {
        format_id: 'yt_thumb_hq',
        ext: 'jpg',
        resolution: '480x360 (HQ)',
        vcodec: 'none',
        acodec: 'none',
        direct_url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        asset_type: 'image',
        note: 'High Quality Video Thumbnail',
      },
      {
        format_id: 'yt_thumb_mq',
        ext: 'jpg',
        resolution: '320x180 (MQ)',
        vcodec: 'none',
        acodec: 'none',
        direct_url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        asset_type: 'image',
        note: 'Medium Video Thumbnail',
      },
      {
        format_id: 'yt_thumb_sd',
        ext: 'jpg',
        resolution: '640x480 (SD)',
        vcodec: 'none',
        acodec: 'none',
        direct_url: `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
        asset_type: 'image',
        note: 'Standard Definition Video Thumbnail',
      },
    ];

    // 3. Fallback Stream Formats (Routed through /api/download engine)
    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const formats: any[] = [
      {
        format_id: 'b',
        ext: 'mp4',
        resolution: 'Best Available HD (MP4)',
        fps: 60,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&formatId=b`,
        asset_type: 'video',
        note: 'Best Available High Definition Video (1080p / 720p)',
      },
      {
        format_id: '137',
        ext: 'mp4',
        resolution: '1080p Full HD',
        fps: 60,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&formatId=137`,
        asset_type: 'video',
        note: 'Full HD 1080p Video + Audio',
      },
      {
        format_id: '22',
        ext: 'mp4',
        resolution: '720p HD',
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&formatId=22`,
        asset_type: 'video',
        note: 'High Definition 720p Video',
      },
      {
        format_id: '135',
        ext: 'mp4',
        resolution: '480p Standard',
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&formatId=135`,
        asset_type: 'video',
        note: 'Standard Definition 480p Video',
      },
      {
        format_id: '18',
        ext: 'mp4',
        resolution: '360p Standard',
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&formatId=18`,
        asset_type: 'video',
        note: 'Standard Definition 360p Video',
      },
      {
        format_id: '133',
        ext: 'mp4',
        resolution: '240p Low Data',
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&formatId=133`,
        asset_type: 'video',
        note: 'Low Bitrate 240p Video',
      },
      {
        format_id: 'audio_best',
        ext: 'mp3',
        resolution: 'Audio Only (Extract MP3)',
        fps: null,
        vcodec: 'none',
        acodec: 'mp3',
        direct_url: `/api/download?url=${encodeURIComponent(canonicalUrl)}&formatId=audio_best&audioOnly=true`,
        asset_type: 'audio',
        note: 'Original High Quality Audio Track (MP3)',
      },
    ];

    return {
      title,
      description: description || `YouTube Video (${videoId})`,
      extracted_text: `YouTube Video: ${title}\nUploader: ${uploader}\nWatch URL: ${canonicalUrl}`,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      duration: null,
      uploader,
      site_name: 'YouTube',
      formats,
      images,
    };
  } catch (err) {
    console.error('[YouTube Fallback] Error resolving YouTube info:', err);
    return null;
  }
}

async function getYtDlpInfo(targetUrl: string, browserCookie?: string) {
  try {
    const args = [
      '--dump-single-json',
      '--playlist-end',
      '20',
      '--no-warnings',
      '--socket-timeout',
      '15',
      '--user-agent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    ];

    if (browserCookie && browserCookie.trim()) {
      args.push('--cookies-from-browser', browserCookie.trim());
    }

    args.push(targetUrl);

    const { stdout } = await execFileAsync('yt-dlp', args, { maxBuffer: 25 * 1024 * 1024, timeout: 22000 });

    if (!stdout || !stdout.trim()) return null;
    const parsed = JSON.parse(stdout.trim().split('\n')[0]);
    if (!parsed) return null;

    const entries: any[] =
      Array.isArray(parsed.entries) && parsed.entries.length > 0
        ? parsed.entries.filter(Boolean)
        : [parsed];
    const isMultiEntry = entries.length > 1;
    if (!parsed.title && !entries[0]?.title) return null;

    const formats: any[] = [];
    const seenFormats = new Set<string>();
    const images: any[] = [];
    const seenImgUrls = new Set<string>();

    const extractEntryFormats = (entry: any, slideIndex?: number) => {
      const entryUrl = entry.webpage_url || targetUrl;
      const rawFormats = Array.isArray(entry.formats) ? entry.formats : [];
      const slidePrefix = slideIndex != null ? `Slide ${slideIndex} • ` : '';

      const sortedRawFormats = [...rawFormats].sort((a: any, b: any) => {
        const aHasV = Boolean(a?.vcodec && a.vcodec !== 'none');
        const aHasA = Boolean(a?.acodec && a.acodec !== 'none');
        const bHasV = Boolean(b?.vcodec && b.vcodec !== 'none');
        const bHasA = Boolean(b?.acodec && b.acodec !== 'none');

        const aRank = aHasV && aHasA ? 3 : aHasV ? 2 : aHasA ? 1 : 0;
        const bRank = bHasV && bHasA ? 3 : bHasV ? 2 : bHasA ? 1 : 0;
        if (bRank !== aRank) return bRank - aRank;

        if (aHasV && bHasV) {
          const hDiff = (b.height || 0) - (a.height || 0);
          if (hDiff !== 0) return hDiff;
          const aMp4 = a.ext === 'mp4' ? 1 : 0;
          const bMp4 = b.ext === 'mp4' ? 1 : 0;
          if (bMp4 !== aMp4) return bMp4 - aMp4;
        }

        return (b.tbr || b.abr || 0) - (a.tbr || a.abr || 0);
      });

      let addedForSlide = 0;
      sortedRawFormats.forEach((fmt: any) => {
        if (isMultiEntry && addedForSlide >= 3) return;
        if (
          !fmt.url ||
          fmt.format_note === 'storyboard' ||
          fmt.protocol === 'mhtml' ||
          fmt.ext === 'mhtml' ||
          ((!fmt.vcodec || fmt.vcodec === 'none') && (!fmt.acodec || fmt.acodec === 'none'))
        )
          return;

        const hasVideo = Boolean(fmt.vcodec && fmt.vcodec !== 'none');
        const hasAudio = Boolean(fmt.acodec && fmt.acodec !== 'none');
        const isCombined = hasVideo && hasAudio;
        const isVideoOnly = hasVideo && !hasAudio;
        const isAudioOnly = !hasVideo && hasAudio;
        const isSegmented =
          fmt.protocol === 'm3u8' ||
          fmt.protocol === 'm3u8_native' ||
          fmt.protocol === 'http_dash_segments' ||
          fmt.protocol === 'dash' ||
          String(fmt.url).includes('.m3u8') ||
          String(fmt.url).includes('.mpd');

        let resolution = 'Standard';
        if (isAudioOnly) {
          const bitrate = fmt.abr || fmt.tbr;
          resolution = bitrate
            ? `Audio Only (${Math.round(bitrate)}kbps ${(fmt.ext || 'm4a').toUpperCase()})`
            : 'Audio Only (Extract MP3/M4A)';
        } else if (fmt.height) {
          resolution = `${fmt.height}p`;
          if (fmt.fps && fmt.fps > 30) resolution += `${fmt.fps}`;
        } else if (fmt.format_note) {
          resolution = fmt.format_note;
        }

        const trackKind = isCombined ? 'av' : isVideoOnly ? 'v' : 'a';
        const key = `${slideIndex ?? 0}_${trackKind}_${resolution}_${fmt.ext}`;
        if (seenFormats.has(key)) return;
        seenFormats.add(key);

        const fmtId = fmt.format_id || `fmt_${formats.length + 1}`;
        const resolvedDirectUrl =
          isVideoOnly || isSegmented
            ? `/api/download?url=${encodeURIComponent(entryUrl)}&formatId=${encodeURIComponent(fmtId)}${isVideoOnly ? '&mergeAudio=true' : ''}`
            : fmt.url;

        const note = isCombined
          ? `${slidePrefix}${fmt.format_note || resolution} • Video + Audio`
          : isVideoOnly
          ? `${slidePrefix}${fmt.format_note || resolution} • Video Only (Auto-Merges Audio via yt-dlp/ffmpeg)`
          : `${slidePrefix}${fmt.format_note || 'Audio Only Track'}`;

        formats.push({
          format_id: isMultiEntry ? `s${slideIndex}_${fmtId}` : fmtId,
          ext: isVideoOnly || isSegmented ? 'mp4' : fmt.ext || (isAudioOnly ? 'mp3' : 'mp4'),
          resolution: `${slidePrefix}${resolution}`,
          fps: fmt.fps || null,
          vcodec: fmt.vcodec || 'none',
          acodec: fmt.acodec || 'none',
          filesize: fmt.filesize || fmt.filesize_approx || null,
          note,
          direct_url: resolvedDirectUrl,
          asset_type: isAudioOnly ? 'audio' : 'video',
        });
        addedForSlide++;
      });

      if (entry.thumbnail && !seenImgUrls.has(entry.thumbnail)) {
        seenImgUrls.add(entry.thumbnail);
        images.push({
          format_id: `img_thumb_${images.length + 1}`,
          ext: 'jpg',
          resolution: isMultiEntry ? `Slide ${slideIndex} Cover` : 'High Res Thumbnail',
          vcodec: 'none',
          acodec: 'none',
          direct_url: entry.thumbnail,
          asset_type: 'image',
          note: isMultiEntry ? `Slide ${slideIndex} Thumbnail` : 'Header OpenGraph Image',
        });
      }
    };

    entries.forEach((entry, idx) => {
      extractEntryFormats(entry, isMultiEntry ? idx + 1 : undefined);
    });

    // If yt-dlp only returned video-only or segmented streams (no pre-merged combined video+audio),
    // add a top "Best Combined (Video + Audio)" option that lets yt-dlp pick & merge the best streams.
    const hasCombinedVideo = formats.some(
      (f) => f.asset_type === 'video' && f.vcodec !== 'none' && f.acodec !== 'none'
    );
    const hasAnyVideo = formats.some((f) => f.asset_type === 'video');
    if (hasAnyVideo && !hasCombinedVideo) {
      formats.unshift({
        format_id: 'b',
        ext: 'mp4',
        resolution: 'Best Combined HD (Video + Audio)',
        fps: 30,
        vcodec: 'h264',
        acodec: 'aac',
        direct_url: `/api/download?url=${encodeURIComponent(targetUrl)}&formatId=b&mergeAudio=true`,
        asset_type: 'video',
        note: 'Auto-Merged Best Video + Audio (Requires yt-dlp/ffmpeg)',
      });
    }

    if (targetUrl.includes('youtube.com') || targetUrl.includes('youtu.be')) {
      const hasBest = formats.some((f) => f.format_id === 'b' || f.resolution?.includes('1080'));
      if (!hasBest) {
        formats.unshift({
          format_id: 'b',
          ext: 'mp4',
          resolution: 'Best Available HD (MP4)',
          fps: 60,
          vcodec: 'h264',
          acodec: 'aac',
          direct_url: `/api/download?url=${encodeURIComponent(targetUrl)}&formatId=b`,
          asset_type: 'video',
          note: 'Best Available High Definition Video (1080p / 720p)',
        });
      }
      const hasAudio = formats.some((f) => f.asset_type === 'audio' || f.format_id === 'audio_best');
      if (!hasAudio) {
        formats.push({
          format_id: 'audio_best',
          ext: 'mp3',
          resolution: 'Audio Only (Extract MP3)',
          fps: null,
          vcodec: 'none',
          acodec: 'mp3',
          direct_url: `/api/download?url=${encodeURIComponent(targetUrl)}&formatId=audio_best&audioOnly=true`,
          asset_type: 'audio',
          note: 'Extracted Original Audio (MP3 Format)',
        });
      }
    }

    if (Array.isArray(parsed.thumbnails)) {
      parsed.thumbnails
        .filter((t: any) => {
          if (!t.url) return false;
          const u = String(t.url);
          if (u.includes('storyboard') || u.includes('/sb/') || u.includes('sqp=')) return false;
          return true;
        })
        .slice(-6)
        .forEach((t: any) => {
          if (t.url && !seenImgUrls.has(t.url)) {
            seenImgUrls.add(t.url);
            images.push({
              format_id: `img_thumb_${images.length + 1}`,
              ext: 'jpg',
              resolution: t.width && t.height ? `${t.width}x${t.height}` : 'Thumbnail',
              vcodec: 'none',
              acodec: 'none',
              direct_url: t.url,
              asset_type: 'image',
              note: `Video Thumbnail ${images.length + 1}`,
            });
          }
        });
    }

    return {
      title: parsed.title || entries[0]?.title || 'Media Stream',
      description: parsed.description || entries[0]?.description || '',
      extracted_text: parsed.description || entries[0]?.description || '',
      thumbnail: parsed.thumbnail || (images.length > 0 ? images[0].direct_url : undefined),
      duration: parsed.duration || entries[0]?.duration || null,
      uploader: parsed.uploader || parsed.channel || entries[0]?.uploader || 'Media Source',
      site_name: parsed.extractor_key || parsed.extractor || 'Video Platform',
      formats,
      images,
      age_limit: typeof parsed.age_limit === 'number' ? parsed.age_limit : null,
      tags: Array.isArray(parsed.tags) ? parsed.tags.map((t: any) => String(t)) : [],
    };
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (
      !targetUrl.includes('instagram.com') &&
      !msg.includes('Unsupported URL') &&
      !msg.includes('ERROR: [generic]') &&
      !msg.includes('Read timed out') &&
      !msg.includes('HTTPSConnectionPool')
    ) {
      console.warn('yt-dlp extraction note:', msg);
    }
    return null;
  }
}

function sanitizeMediaInfo(info: any, targetUrl: string) {
  if (!info) return info;
  const isInstagram = targetUrl.includes('instagram.com') || (info.site_name && info.site_name.toLowerCase().includes('instagram'));

  const seenIds = new Set<string>();

  const wrapUrl = (u?: string) => {
    if (!u) return u;
    if (isInstagram || u.includes('cdninstagram.com') || u.includes('fbcdn.net')) {
      if (!u.startsWith('/api/download')) {
        return `/api/download?directUrl=${encodeURIComponent(u)}`;
      }
    }
    return u;
  };

  if (Array.isArray(info.images)) {
    info.images = info.images.filter((img: any) => {
      if (!img || !img.direct_url) return false;
      const urlStr = String(img.direct_url);
      if (urlStr.includes('iVBOR') || urlStr.includes('data:image') || urlStr.includes('%2FiVBOR') || urlStr.length < 10) {
        return false;
      }
      return true;
    }).map((img: any, idx: number) => {
      let cleanUrl = wrapUrl(img.direct_url);
      let id = img.format_id || `img_${idx + 1}`;
      if (seenIds.has(id)) {
        id = `${id}_${idx + 1}`;
      }
      seenIds.add(id);

      return {
        ...img,
        format_id: id,
        direct_url: cleanUrl,
      };
    });
  }

  if (Array.isArray(info.formats)) {
    info.formats = info.formats.map((fmt: any, idx: number) => {
      let id = fmt.format_id || `fmt_${idx + 1}`;
      if (seenIds.has(id)) {
        id = `${id}_${idx + 1}`;
      }
      seenIds.add(id);

      return {
        ...fmt,
        format_id: id,
      };
    });
  }

  if (info.thumbnail) {
    info.thumbnail = wrapUrl(info.thumbnail);
  }

  return info;
}

// Dedicated Twitter / X Fallback Resolver
async function getTwitterFallbackInfo(targetUrl: string) {
  try {
    const tweetIdMatch = targetUrl.match(/status\/(\d+)/i) || targetUrl.match(/\/(\d{15,25})(?:\?|\/|$)/);
    if (!tweetIdMatch) return null;
    const tweetId = tweetIdMatch[1];

    let tweet: any = null;

    // 1. Try fxtwitter API
    try {
      const fxRes = await fetch(`https://api.fxtwitter.com/status/${tweetId}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'application/json',
        },
        cache: 'no-store',
      });
      if (fxRes.ok) {
        const data = await fxRes.json().catch(() => null);
        if (data?.tweet) {
          tweet = data.tweet;
        }
      }
    } catch (e) {
      console.warn('fxtwitter fetch error:', e);
    }

    // 2. Fallback: vxtwitter API if fxtwitter fails
    if (!tweet) {
      try {
        const vxRes = await fetch(`https://api.vxtwitter.com/Twitter/status/${tweetId}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': 'application/json',
          },
          cache: 'no-store',
        });
        if (vxRes.ok) {
          const vxData = await vxRes.json().catch(() => null);
          if (vxData) {
            tweet = {
              text: vxData.text || '',
              author: {
                name: vxData.user_name || '',
                screen_name: vxData.user_screen_name || '',
                avatar_url: vxData.user_profile_image_url || '',
              },
              media: {
                videos: Array.isArray(vxData.media_extended)
                  ? vxData.media_extended.filter((m: any) => m.type === 'video' || m.type === 'gif').map((m: any) => ({
                      url: m.url,
                      thumbnail_url: m.thumbnail_url,
                      duration: m.duration_millis ? m.duration_millis / 1000 : null,
                      variants: [{ url: m.url, content_type: 'video/mp4' }],
                    }))
                  : [],
                photos: Array.isArray(vxData.media_extended)
                  ? vxData.media_extended.filter((m: any) => m.type === 'image').map((m: any) => ({
                      url: m.url,
                    }))
                  : [],
              },
            };
          }
        }
      } catch (e) {
        console.warn('vxtwitter fetch error:', e);
      }
    }

    if (tweet) {
      const rawText = tweet.text || '';
      const title = rawText
        ? (rawText.length > 90 ? rawText.slice(0, 90) + '...' : rawText)
        : (tweet.author?.name ? `${tweet.author.name}'s Post on X` : 'Twitter Video');
      const description = rawText;
      const uploader = tweet.author?.name
        ? `${tweet.author.name} (@${tweet.author.screen_name || ''})`
        : 'Twitter / X User';

      const rawVideos = tweet.media?.videos || tweet.quote?.media?.videos || [];
      const allMedia = [
        ...(Array.isArray(tweet.media?.all) ? tweet.media.all : []),
        ...(Array.isArray(tweet.quote?.media?.all) ? tweet.quote.media.all : []),
      ];

      const videoItems: any[] = [];
      if (Array.isArray(rawVideos) && rawVideos.length > 0) {
        videoItems.push(...rawVideos);
      } else {
        allMedia.forEach((m: any) => {
          if (m && (m.type === 'video' || m.type === 'gif' || m.format === 'video/mp4' || (Array.isArray(m.variants) && m.variants.length > 0))) {
            videoItems.push(m);
          }
        });
      }

      const formats: any[] = [];
      const seenFmtUrls = new Set<string>();

      videoItems.forEach((video: any, vIdx: number) => {
        const variants: any[] = (video.variants || []).filter((v: any) =>
          v && (v.content_type === 'video/mp4' || (v.url && v.url.includes('.mp4')))
        );

        // Sort by bitrate descending (highest quality first)
        variants.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

        variants.forEach((v: any, idx: number) => {
          if (!v.url || seenFmtUrls.has(v.url)) return;
          seenFmtUrls.add(v.url);

          const dimMatch = v.url.match(/\/(\d+x\d+)\//);
          let resLabel = dimMatch
            ? dimMatch[1]
            : (video.width && video.height ? `${video.width}x${video.height}` : 'HD Video');

          let maxDim = 0;
          if (dimMatch) {
            const parts = dimMatch[1].split('x').map((n: string) => parseInt(n) || 0);
            maxDim = Math.max(parts[0], parts[1]);
          } else if (video.width || video.height) {
            maxDim = Math.max(video.width || 0, video.height || 0);
          }

          let resTitle = `Standard Video (${resLabel})`;
          if (maxDim >= 1080) resTitle = `1080p Full HD (${resLabel})`;
          else if (maxDim >= 720) resTitle = `720p HD Video (${resLabel})`;
          else if (maxDim >= 480) resTitle = `480p Video (${resLabel})`;

          formats.push({
            format_id: `twitter_vid_${vIdx + 1}_${idx + 1}`,
            ext: 'mp4',
            resolution: resTitle,
            vcodec: 'h264',
            acodec: 'aac',
            direct_url: v.url,
            asset_type: 'video',
            note: `Twitter MP4 Video (${resLabel})`,
          });
        });

        // If no variants matched but video has direct url
        if (variants.length === 0 && video.url && !seenFmtUrls.has(video.url)) {
          seenFmtUrls.add(video.url);
          formats.push({
            format_id: `twitter_vid_${vIdx + 1}_main`,
            ext: 'mp4',
            resolution: video.width && video.height ? `${video.width}x${video.height}` : 'HD Video',
            vcodec: 'h264',
            acodec: 'aac',
            direct_url: video.url,
            asset_type: 'video',
            note: 'Twitter MP4 Video Stream',
          });
        }

        // Add Audio-only extraction format pointing to the highest quality stream
        const highestStream = variants[0]?.url || video.url;
        if (highestStream) {
          formats.push({
            format_id: `twitter_audio_${vIdx + 1}`,
            ext: 'mp3',
            resolution: 'Audio Only (Extract MP3)',
            vcodec: 'none',
            acodec: 'mp3',
            direct_url: highestStream,
            asset_type: 'audio',
            note: 'Original Audio Track (MP3)',
          });
        }
      });

      const images: any[] = [];
      const seenImgUrls = new Set<string>();

      // Photos from tweet
      const photoItems = [
        ...(Array.isArray(tweet.media?.photos) ? tweet.media.photos : []),
        ...(Array.isArray(tweet.quote?.media?.photos) ? tweet.quote.media.photos : []),
        ...allMedia.filter((m: any) => m && (m.type === 'photo' || (!m.variants && m.url && !m.url.includes('.mp4')))),
      ];

      photoItems.forEach((p: any, idx: number) => {
        const pUrl = p?.url;
        if (pUrl && !seenImgUrls.has(pUrl)) {
          seenImgUrls.add(pUrl);
          images.push({
            format_id: `twitter_photo_${idx + 1}`,
            ext: 'jpg',
            resolution: p.width && p.height ? `${p.width}x${p.height}` : 'High Res Photo',
            vcodec: 'none',
            acodec: 'none',
            direct_url: pUrl,
            asset_type: 'image',
            note: `Twitter Photo ${idx + 1}`,
          });
        }
      });

      // Video poster thumbnails
      videoItems.forEach((v: any, idx: number) => {
        const thumb = v?.thumbnail_url;
        if (thumb && !seenImgUrls.has(thumb)) {
          seenImgUrls.add(thumb);
          images.push({
            format_id: `twitter_thumb_${idx + 1}`,
            ext: 'jpg',
            resolution: 'Video Poster Thumbnail',
            vcodec: 'none',
            acodec: 'none',
            direct_url: thumb,
            asset_type: 'image',
            note: `Video ${idx + 1} Poster Thumbnail`,
          });
        }
      });

      // Author avatar
      if (tweet.author?.avatar_url && !seenImgUrls.has(tweet.author.avatar_url)) {
        seenImgUrls.add(tweet.author.avatar_url);
        images.push({
          format_id: 'twitter_author_avatar',
          ext: 'jpg',
          resolution: 'Author Profile Avatar',
          vcodec: 'none',
          acodec: 'none',
          direct_url: tweet.author.avatar_url,
          asset_type: 'image',
          note: `${uploader} Avatar`,
        });
      }

      // Author banner
      if (tweet.author?.banner_url && !seenImgUrls.has(tweet.author.banner_url)) {
        seenImgUrls.add(tweet.author.banner_url);
        images.push({
          format_id: 'twitter_author_banner',
          ext: 'jpg',
          resolution: 'Author Profile Banner',
          vcodec: 'none',
          acodec: 'none',
          direct_url: tweet.author.banner_url,
          asset_type: 'image',
          note: `${uploader} Banner`,
        });
      }

      const primaryThumbnail =
        videoItems[0]?.thumbnail_url || photoItems[0]?.url || tweet.author?.avatar_url;

      if (formats.length > 0 || images.length > 0) {
        return {
          title,
          description,
          extracted_text: description,
          thumbnail: primaryThumbnail,
          duration: videoItems[0]?.duration || null,
          uploader: `Twitter/X • ${uploader}`,
          site_name: 'Twitter / X',
          formats,
          images,
        };
      }
    }
  } catch (err) {
    console.error('Twitter fallback resolver error:', err);
  }
  return null;
}

export async function GET(request: Request) {
  try {
    const requestUrl = request.url || 'http://localhost';
    const { searchParams } = new URL(requestUrl);
    const rawUrl = searchParams.get('url');
    const browserCookie = searchParams.get('browser') || undefined;

    if (!rawUrl) {
      return NextResponse.json({ status: 'ok', message: 'Media Grabber API Info Endpoint' });
    }

    const url = rawUrl.trim();
    let targetUrlObj: URL;
    try {
      targetUrlObj = new URL(url);
    } catch (e) {
      return NextResponse.json({ error: 'Invalid URL format provided.' }, { status: 400 });
    }

    const domain = targetUrlObj.hostname || 'web-source';

    // Basic web security vetting
    const isHttp = url.startsWith('http://') || url.startsWith('https://');
    if (!isHttp) {
      return NextResponse.json(
        { error: 'Security Warning: Only HTTP and HTTPS protocols are allowed.' },
        { status: 400 }
      );
    }

    const isLocal =
      domain === 'localhost' ||
      domain === '127.0.0.1' ||
      domain.startsWith('192.168.') ||
      domain.startsWith('10.');

    if (isLocal) {
      return NextResponse.json(
        { error: 'Security Warning: Blocked local network access.' },
        { status: 403 }
      );
    }

    // Layer 1 Content Guard: Instant Domain, TLD & URL Slug Filter (Pre-Fetch)
    const urlGuard = checkUrlSafety(url);
    if (urlGuard.blocked) {
      return NextResponse.json({ error: urlGuard.reason }, { status: 403 });
    }

    // Layer 2 helper: validates extracted metadata / age_limit / HTML RTA tags before responding
    const guardedJsonResponse = (payload: any, targetUrl: string, html?: string) => {
      const metaGuard = checkMetadataSafety({
        url: targetUrl,
        title: payload?.title,
        description: payload?.description,
        uploader: payload?.uploader,
        tags: payload?.tags,
        ageLimit: payload?.age_limit,
        html,
      });
      if (metaGuard.blocked) {
        return NextResponse.json({ error: metaGuard.reason }, { status: 403 });
      }
      const { age_limit: _ageLimit, tags: _tags, ...cleanPayload } = payload || {};
      return NextResponse.json(sanitizeMediaInfo(cleanPayload, targetUrl));
    };

    // Detect App Store / Store domains
    const isAppStore =
      domain.includes('apps.apple.com') ||
      domain.includes('play.google.com') ||
      domain.includes('apps.microsoft.com') ||
      domain.includes('microsoft.com') ||
      domain.includes('steampowered.com') ||
      domain.includes('amazon.com');

    const security = {
      is_safe: true,
      risk_level: url.startsWith('https') ? 'safe' : 'caution',
      domain,
      protocol: url.startsWith('https') ? 'https' : 'http',
      category: isAppStore ? 'app_store' : 'web_page',
      warnings: url.startsWith('https') ? [] : ['Unencrypted HTTP link detected.'],
      file_extension: null,
    };

    // Direct media file link detection (video, audio and image files)
    const pathname = targetUrlObj.pathname.toLowerCase();
    const directExtMatch = pathname.match(
      /\.(mp4|webm|mkv|mov|avi|m4v|mp3|m4a|wav|aac|flac|ogg|png|jpe?g|webp|gif|avif|svg)$/i
    );
    if (directExtMatch) {
      const ext = directExtMatch[1].toLowerCase();
      const isVideo = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v'].includes(ext);
      const isAudio = ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg'].includes(ext);
      const isImage = !isVideo && !isAudio;
      const pathSegments = targetUrlObj.pathname.split('/').filter(Boolean);
      const rawName = pathSegments.length > 0 ? pathSegments[pathSegments.length - 1] : 'Direct Media';
      const cleanTitle = decodeURIComponent(rawName);

      const directAsset = {
        format_id: isImage ? 'direct_image' : 'direct_file',
        ext,
        resolution: isVideo
          ? 'Original High Definition Stream'
          : isImage
          ? 'Original Resolution'
          : 'Original Audio Track',
        fps: isVideo ? 30 : null,
        vcodec: isVideo ? 'h264' : 'none',
        acodec: isVideo ? 'aac' : isImage ? 'none' : ext,
        direct_url: url,
        asset_type: isVideo ? 'video' : isAudio ? 'audio' : 'image',
        note: isVideo
          ? 'Original Direct Video Stream'
          : isImage
          ? 'Original Image Asset'
          : 'Original Direct Audio Stream',
      };

      const directFormats: any[] = isImage ? [] : [directAsset];

      if (isVideo) {
        directFormats.push({
          format_id: 'audio_direct_extract',
          ext: 'mp3',
          resolution: 'Audio Only (Extract MP3)',
          fps: null,
          vcodec: 'none',
          acodec: 'mp3',
          direct_url: `/api/download?url=${encodeURIComponent(url)}&directUrl=${encodeURIComponent(url)}&audioOnly=true`,
          asset_type: 'audio',
          note: 'Extracted MP3 Audio Track',
        });
      }

      return NextResponse.json(
        sanitizeMediaInfo(
          {
            title: cleanTitle,
            description: `Direct media file hosted on ${domain}`,
            extracted_text: `Direct media file: ${url}`,
            thumbnail: isImage ? url : undefined,
            duration: null,
            uploader: domain,
            site_name: 'Direct Media Source',
            formats: directFormats,
            images: isImage ? [directAsset] : [],
            security: {
              ...security,
              category: 'direct_media',
              file_extension: ext,
            },
          },
          url
        )
      );
    }

    let extractedText = '';
    const images: any[] = [];
    const seenUrls = new Set<string>();
    const formats: any[] = [];
    const seenMediaUrls = new Set<string>();

    const addImage = (rawImgUrl: string, note: string) => {
      if (!rawImgUrl || rawImgUrl.startsWith('data:')) return;
      let absUrl = rawImgUrl.startsWith('//') ? `https:${rawImgUrl}` : makeAbsoluteUrl(rawImgUrl, url);
      if (!absUrl || seenUrls.has(absUrl)) return;
      seenUrls.add(absUrl);

      // Ignore 16x16 / 32x32 website favicons or tiny website logos when processing social media streams
      if (absUrl.includes('favicon') || absUrl.includes('apple-touch-icon') || absUrl.includes('/logo-') || absUrl.includes('/logo.')) {
        if (domain.includes('tiktok.com') || domain.includes('youtube.com') || domain.includes('facebook.com') || domain.includes('instagram.com')) {
          return;
        }
      }

      const extMatch = absUrl.match(/\.(png|jpg|jpeg|webp|gif|svg|avif)/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'png';

      // Proxy Instagram image URLs to avoid hotlink 403 errors in browser
      const finalUrl = (absUrl.includes('cdninstagram.com') || absUrl.includes('fbcdn.net'))
        ? `/api/download?directUrl=${encodeURIComponent(absUrl)}`
        : absUrl;

      images.push({
        format_id: `img_${seenUrls.size}`,
        ext,
        resolution: 'High Res Asset',
        vcodec: 'none',
        acodec: 'none',
        direct_url: finalUrl,
        asset_type: 'image',
        note,
      });
    };

    let title = `${domain} Asset`;
    let description = '';
    let primaryThumbnail: string | undefined = undefined;
    let uploader = domain;
    let site_name = isAppStore ? 'App Store Listing' : 'Web Media Source';

    // -------------------------------------------------------------
    // SPECIAL HANDLER 0: YouTube & Video Streaming Extractor (yt-dlp)
    // -------------------------------------------------------------
    const isMediaStream =
      domain.includes('youtube.com') ||
      domain.includes('youtu.be') ||
      domain.includes('tiktok.com') ||
      domain.includes('instagram.com') ||
      domain.includes('instagr.am') ||
      domain.includes('twitter.com') ||
      domain.includes('x.com') ||
      domain.includes('vimeo.com') ||
      domain.includes('twitch.tv') ||
      domain.includes('facebook.com') ||
      domain.includes('fb.watch') ||
      domain.includes('dailymotion.com') ||
      domain.includes('reddit.com') ||
      domain.includes('redd.it') ||
      domain.includes('v.redd.it') ||
      domain.includes('soundcloud.com') ||
      domain.includes('bandcamp.com') ||
      domain.includes('rumble.com') ||
      domain.includes('streamable.com') ||
      domain.includes('pinterest.com') ||
      domain.includes('pin.it') ||
      domain.includes('bilibili.com') ||
      domain.includes('mixcloud.com') ||
      domain.includes('audiomack.com') ||
      domain.includes('threads.net') ||
      domain.includes('threads.com') ||
      domain.includes('bsky.app') ||
      domain.includes('linkedin.com') ||
      domain.includes('tumblr.com') ||
      domain.includes('vk.com') ||
      domain.includes('vkvideo.ru') ||
      domain.includes('loom.com');

    // Fast HEAD probe for extensionless direct media URLs (CDNs, S3 presigned URLs, short links)
    if (!isMediaStream && !isAppStore) {
      const probed = await probeDirectMedia(url);
      if (probed) {
        const redirectGuard = checkUrlSafety(probed.finalUrl);
        if (redirectGuard.blocked) {
          return NextResponse.json({ error: redirectGuard.reason }, { status: 403 });
        }
        const isImg = probed.assetType === 'image';
        const isVid = probed.assetType === 'video';
        const isHlsOrDash = probed.ext === 'm3u8' || probed.ext === 'mpd';
        const directAsset = {
          format_id: isImg ? 'direct_image' : 'direct_file',
          ext: isHlsOrDash ? 'mp4' : probed.ext,
          resolution: isHlsOrDash
            ? 'Adaptive HD Stream'
            : isVid
            ? 'Original Video Stream'
            : isImg
            ? 'Original Resolution'
            : 'Original Audio Track',
          fps: isVid ? 30 : null,
          vcodec: isVid ? 'h264' : 'none',
          acodec: isVid ? 'aac' : isImg ? 'none' : probed.ext,
          filesize: probed.filesize,
          direct_url: probed.finalUrl,
          asset_type: probed.assetType,
          note: isHlsOrDash
            ? 'Adaptive Streaming Manifest'
            : isVid
            ? 'Original Direct Video Stream'
            : isImg
            ? 'Original Image Asset'
            : 'Original Direct Audio Stream',
        };

        const directFormats: any[] = isImg ? [] : [directAsset];
        if (isVid) {
          directFormats.push({
            format_id: 'audio_direct_extract',
            ext: 'mp3',
            resolution: 'Audio Only (Extract MP3)',
            fps: null,
            vcodec: 'none',
            acodec: 'mp3',
            direct_url: `/api/download?url=${encodeURIComponent(probed.finalUrl)}&directUrl=${encodeURIComponent(probed.finalUrl)}&audioOnly=true`,
            asset_type: 'audio',
            note: 'Extracted MP3 Audio Track',
          });
        }

        return NextResponse.json(
          sanitizeMediaInfo(
            {
              title: probed.filename,
              description: `Direct media file hosted on ${domain}`,
              extracted_text: `Direct media file: ${probed.finalUrl}`,
              thumbnail: isImg ? probed.finalUrl : undefined,
              duration: null,
              uploader: domain,
              site_name: 'Direct Media Source',
              formats: directFormats,
              images: isImg ? [directAsset] : [],
              security: {
                ...security,
                category: 'direct_media',
                file_extension: probed.ext,
              },
            },
            probed.finalUrl
          )
        );
      }
    }

    // Dedicated Twitter / X Fast Resolver (Run first to extract high-res direct streams without yt-dlp timeout)
    if (domain.includes('twitter.com') || domain.includes('x.com') || url.includes('twitter.com') || url.includes('x.com')) {
      const twitterData = await getTwitterFallbackInfo(url);
      if (twitterData && (twitterData.formats?.length > 0 || twitterData.images?.length > 0)) {
        return guardedJsonResponse(
          {
            ...twitterData,
            security: {
              ...security,
              category: 'media_stream',
            },
          },
          url
        );
      }
    }

    // Dedicated Instagram GraphQL Resolver (Reels, Posts, Carousels — works serverless on Vercel with zero auth!)
    // If a Reel/TV link fails to return video formats here, fall through to yt-dlp before falling back to images.
    let cachedIgFallback: any = null;
    const isInstagramUrl =
      domain.includes('instagram.com') ||
      domain.includes('instagr.am') ||
      url.includes('instagram.com') ||
      url.includes('instagr.am');
    if (isInstagramUrl) {
      const igData = await extractInstagramMedia(url);
      const expectsVideo = /\/(reel|reels|tv)\//i.test(url);
      if (igData) {
        const hasVideo = igData.formats.some((f) => f.asset_type === 'video');
        if (hasVideo || (!expectsVideo && igData.images.length > 0)) {
          return guardedJsonResponse(
            {
              ...igData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
        // Keep image-only result as last-resort fallback after yt-dlp
        cachedIgFallback = igData;
      }
    }

    // Dedicated Bluesky Fast Resolver (Multi-image carousels & HLS videos via public ATProto API)
    if (domain.includes('bsky.app')) {
      const bskyData = await extractBlueskyMedia(url);
      if (bskyData) {
        return guardedJsonResponse(
          {
            ...bskyData,
            security: {
              ...security,
              category: 'media_stream',
            },
          },
          url
        );
      }
    }

    if (isMediaStream || !isAppStore) {
      const ytData = await getYtDlpInfo(url, browserCookie);
      if (ytData) {
        const ytGuard = checkMetadataSafety({
          url,
          title: ytData.title,
          description: ytData.description,
          uploader: ytData.uploader,
          tags: ytData.tags,
          ageLimit: ytData.age_limit,
        });
        if (ytGuard.blocked) {
          return NextResponse.json({ error: ytGuard.reason }, { status: 403 });
        }
      }
      if (ytData && ((ytData.formats && ytData.formats.length > 0) || (ytData.images && ytData.images.length > 0))) {
        return guardedJsonResponse(
          {
            ...ytData,
            security: {
              ...security,
              category: 'media_stream',
            },
          },
          url
        );
      }

      // Dedicated YouTube Fallback Extractor (Run if yt-dlp failed, timed out, or blocked)
      if (domain.includes('youtube.com') || domain.includes('youtu.be') || url.includes('youtube.com') || url.includes('youtu.be')) {
        const youtubeData = await getYouTubeFallbackInfo(url);
        if (youtubeData && (youtubeData.formats?.length > 0 || youtubeData.images?.length > 0)) {
          return guardedJsonResponse(
            {
              ...youtubeData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
      }

      // Dedicated TikTok Fallback Extractor (HD video + audio + multi-photo carousels)
      if (domain.includes('tiktok.com') || url.includes('tiktok.com')) {
        const tiktokData = await extractTikTokMedia(url);
        if (tiktokData && (tiktokData.formats?.length > 0 || tiktokData.images?.length > 0)) {
          return guardedJsonResponse(
            {
              ...tiktokData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
      }

      // Dedicated Instagram Last-Resort Fallback (if GraphQL + yt-dlp both missed video)
      if (isInstagramUrl && cachedIgFallback) {
        return guardedJsonResponse(
          {
            ...cachedIgFallback,
            security: {
              ...security,
              category: 'media_stream',
            },
          },
          url
        );
      }

      // Dedicated Reddit Fallback Extractor (v.redd.it video + multi-image galleries)
      if (domain.includes('reddit.com') || domain.includes('redd.it')) {
        const redditData = await extractRedditMedia(url);
        if (redditData) {
          return guardedJsonResponse(
            {
              ...redditData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
      }

      // Dedicated Pinterest Fallback Extractor (Video pins, Idea carousels, full-res originals)
      if (domain.includes('pinterest.com') || domain.includes('pin.it')) {
        const pinData = await extractPinterestMedia(url);
        if (pinData) {
          return guardedJsonResponse(
            {
              ...pinData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
      }

      // Dedicated Facebook Fallback Extractor (HD/SD Reels & Watch videos)
      if (domain.includes('facebook.com') || domain.includes('fb.watch')) {
        const fbData = await extractFacebookMedia(url);
        if (fbData) {
          return guardedJsonResponse(
            {
              ...fbData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
      }

      // Dedicated Vimeo Fallback Extractor (Progressive MP4 + HLS)
      if (domain.includes('vimeo.com')) {
        const vimeoData = await extractVimeoMedia(url);
        if (vimeoData) {
          return guardedJsonResponse(
            {
              ...vimeoData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
      }

      // Dedicated Twitter / X Fallback Extractor
      if (domain.includes('twitter.com') || domain.includes('x.com') || url.includes('twitter.com') || url.includes('x.com')) {
        const twitterData = await getTwitterFallbackInfo(url);
        if (twitterData && (twitterData.formats?.length > 0 || twitterData.images?.length > 0)) {
          return guardedJsonResponse(
            {
              ...twitterData,
              security: {
                ...security,
                category: 'media_stream',
              },
            },
            url
          );
        }
      }
    }

    // -------------------------------------------------------------
    // SPECIAL HANDLER 1: Microsoft Store Display Catalog API
    // -------------------------------------------------------------
    const msProductIdMatch = url.match(/detail\/([a-zA-Z0-9]{12})/i) || url.match(/\/([a-zA-Z0-9]{12})(?:\?|\/|$)/i);
    if ((domain.includes('apps.microsoft.com') || domain.includes('microsoft.com')) && msProductIdMatch) {
      const productId = msProductIdMatch[1];
      try {
        const msCatalogUrl = `https://displaycatalog.mp.microsoft.com/v7.0/products/${productId}?market=US&languages=en-us`;
        const msRes = await fetch(msCatalogUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122.0.0.0 Safari/537.36',
          },
        });

        if (msRes.ok) {
          const catalogData = await msRes.json();
          const product = catalogData.Product || catalogData.Products?.[0];
          const localized = product?.LocalizedProperties?.[0];

          if (localized) {
            title = localized.ProductTitle || title;
            description = localized.ProductDescription || description;
            uploader = localized.PublisherName || uploader;
            site_name = 'Microsoft Store';

            const msImages = localized.Images || [];
            let screenshotIndex = 1;

            // First pass: extract Logos, Icons & Artwork
            msImages.forEach((imgObj: any) => {
              const imgUrl = imgObj.Uri || imgObj.Url;
              const purpose = imgObj.ImagePurpose || '';
              if (imgUrl && (purpose === 'Logo' || purpose === 'Poster' || purpose === 'Tile' || purpose === 'BoxArt' || purpose === 'SuperHeroArt')) {
                const width = imgObj.Width && imgObj.Height ? `${imgObj.Width}x${imgObj.Height}` : purpose;
                const caption = imgObj.Caption ? ` (${imgObj.Caption})` : '';
                addImage(imgUrl, `App ${purpose} ${width}${caption}`);
                if (!primaryThumbnail) primaryThumbnail = imgUrl.startsWith('//') ? `https:${imgUrl}` : imgUrl;
              }
            });

            // Second pass: extract 100% of Screenshots
            msImages.forEach((imgObj: any) => {
              const imgUrl = imgObj.Uri || imgObj.Url;
              const purpose = imgObj.ImagePurpose || '';
              if (imgUrl && purpose === 'Screenshot') {
                const width = imgObj.Width && imgObj.Height ? `${imgObj.Width}x${imgObj.Height}` : 'Screenshot';
                const caption = imgObj.Caption ? ` - ${imgObj.Caption}` : '';
                addImage(imgUrl, `App Screenshot ${screenshotIndex++} (${width})${caption}`);
              }
            });
          }
        }
      } catch (e) {
        console.error('Microsoft Display Catalog API fetch error:', e);
      }
    }

    // -------------------------------------------------------------
    // SPECIAL HANDLER 2: Apple App Store iTunes Lookup API
    // -------------------------------------------------------------
    const appleAppIdMatch = url.match(/id([0-9]+)/i);
    if (domain.includes('apps.apple.com') && appleAppIdMatch) {
      const appId = appleAppIdMatch[1];
      try {
        const appleLookupUrl = `https://itunes.apple.com/lookup?id=${appId}`;
        const appleRes = await fetch(appleLookupUrl);
        if (appleRes.ok) {
          const appleData = await appleRes.json();
          const app = appleData.results?.[0];
          if (app) {
            title = app.trackName || title;
            description = app.description || description;
            uploader = app.artistName || uploader;
            site_name = 'Apple App Store';

            const iconUrl = app.artworkUrl512 || app.artworkUrl100;
            if (iconUrl) {
              addImage(iconUrl, 'App Store Icon / Logo (512x512)');
              if (!primaryThumbnail) primaryThumbnail = iconUrl;
            }

            if (Array.isArray(app.screenshotUrls)) {
              app.screenshotUrls.forEach((sUrl: string, idx: number) => {
                addImage(sUrl, `iPhone Screenshot ${idx + 1}`);
              });
            }

            if (Array.isArray(app.ipadScreenshotUrls)) {
              app.ipadScreenshotUrls.forEach((sUrl: string, idx: number) => {
                addImage(sUrl, `iPad Screenshot ${idx + 1}`);
              });
            }
          }
        }
      } catch (e) {
        console.error('Apple iTunes Lookup API error:', e);
      }
    }

    // -------------------------------------------------------------
    // UNIVERSAL TIER 1 WEB EXTRACTOR (DOM + oEmbed + JSON Hydration + Media)
    // -------------------------------------------------------------
    // Fetch raw HTML if images are low or title is default
    let botWallError: string | null = null;
    let fetchedHtmlForGuard = '';
    if (images.length < 3 || title === `${domain} Asset`) {
      try {
        const page = await fetchUniversalPage(url);
        const resolvedUrl = page.finalUrl || url;

        // Layer 1 check on final redirected URL + Layer 2 HTML RTA meta check
        const resolvedUrlGuard = checkUrlSafety(resolvedUrl);
        if (resolvedUrlGuard.blocked) {
          return NextResponse.json({ error: resolvedUrlGuard.reason }, { status: 403 });
        }
        if (page.html) {
          fetchedHtmlForGuard = page.html;
          const htmlGuard = checkMetadataSafety({ url: resolvedUrl, html: page.html });
          if (htmlGuard.blocked) {
            return NextResponse.json({ error: htmlGuard.reason }, { status: 403 });
          }
        }

        // CDN links often have no file extension, so sniff the content type.
        const detectedDirect = extFromContentType(page.contentType);
        if (detectedDirect) {
          const isImg = detectedDirect.assetType === 'image';
          const isVid = detectedDirect.assetType === 'video';
          const ext = detectedDirect.ext;
          const directName = (() => {
            try {
              const segs = new URL(resolvedUrl).pathname.split('/').filter(Boolean);
              return decodeURIComponent(segs[segs.length - 1] || 'media_asset');
            } catch {
              return 'media_asset';
            }
          })();

          return NextResponse.json(
            sanitizeMediaInfo(
              {
                title: directName,
                description: `Direct media asset hosted on ${domain}`,
                extracted_text: `Direct media file: ${resolvedUrl}`,
                thumbnail: isImg ? resolvedUrl : undefined,
                duration: null,
                uploader: domain,
                site_name: 'Direct Media Source',
                formats: isImg
                  ? []
                  : [
                      {
                        format_id: 'direct_file',
                        ext: ext === 'm3u8' || ext === 'mpd' ? 'mp4' : ext,
                        resolution: 'Original Quality',
                        vcodec: isVid ? 'h264' : 'none',
                        acodec: isVid ? 'aac' : ext,
                        filesize: page.contentLength,
                        direct_url: resolvedUrl,
                        asset_type: detectedDirect.assetType,
                        note: 'Original Direct Stream',
                      },
                    ],
                images: isImg
                  ? [
                      {
                        format_id: 'direct_image',
                        ext,
                        resolution: 'Original Resolution',
                        vcodec: 'none',
                        acodec: 'none',
                        filesize: page.contentLength,
                        direct_url: resolvedUrl,
                        asset_type: 'image',
                        note: 'Original Image Asset',
                      },
                    ]
                  : [],
                security: { ...security, category: 'direct_media', file_extension: ext },
              },
              resolvedUrl
            )
          );
        }

        const universal = await extractUniversalFromHtml(page.html, resolvedUrl);

        if (title === `${domain} Asset` && universal.title) title = universal.title;
        if (!description && universal.description) description = universal.description;
        if (!extractedText && universal.extracted_text) extractedText = universal.extracted_text;
        if (uploader === domain && universal.uploader) uploader = universal.uploader;
        if ((site_name === 'Web Media Source' || site_name === 'App Store Listing') && universal.site_name) {
          site_name = universal.site_name;
        }
        if (!primaryThumbnail && universal.thumbnail) {
          primaryThumbnail = universal.thumbnail;
        }

        for (const fmt of universal.formats) {
          if (!seenMediaUrls.has(fmt.direct_url)) {
            seenMediaUrls.add(fmt.direct_url);
            formats.push(fmt);
          }
        }

        for (const img of universal.images) {
          if (!seenUrls.has(img.direct_url)) {
            seenUrls.add(img.direct_url);
            images.push(img);
          }
        }

        // Resolve embedded video iframes discovered in DOM or oEmbed (YouTube, Vimeo, etc.)
        for (const iframeUrl of universal.embeddedIframes.slice(0, 5)) {
          const ytMatch = iframeUrl.match(/(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
          if (ytMatch && ytMatch[1]) {
            const ytFallback = await getYouTubeFallbackInfo(`https://www.youtube.com/watch?v=${ytMatch[1]}`);
            if (ytFallback && ytFallback.formats) {
              if (!title || title === `${domain} Asset`) title = ytFallback.title;
              if (!primaryThumbnail && ytFallback.thumbnail) primaryThumbnail = ytFallback.thumbnail;
              ytFallback.formats.forEach((f: any) => {
                formats.push({
                  ...f,
                  note: `Embedded YouTube: ${f.note || f.resolution}`,
                });
              });
              if (ytFallback.images) {
                ytFallback.images.forEach((img: any) => {
                  if (!seenUrls.has(img.direct_url)) {
                    seenUrls.add(img.direct_url);
                    images.push(img);
                  }
                });
              }
            }
          } else if (iframeUrl.includes('vimeo.com')) {
            formats.push({
              format_id: `vimeo_embed_${formats.length + 1}`,
              ext: 'mp4',
              resolution: 'Vimeo Embedded Video',
              fps: 30,
              vcodec: 'h264',
              acodec: 'aac',
              direct_url: iframeUrl,
              asset_type: 'video',
              note: 'Embedded Vimeo Video',
            });
          }
        }
      } catch (e: any) {
        if (e?.botWall) {
          botWallError = botWallMessage(url);
        } else if (
          e?.name === 'TimeoutError' ||
          e?.code === 'UND_ERR_CONNECT_TIMEOUT' ||
          e?.message?.includes('timeout') ||
          e?.cause?.code === 'UND_ERR_CONNECT_TIMEOUT'
        ) {
          console.warn(`[HTML Scraper] Network timeout fetching metadata for ${domain}`);
        } else {
          console.warn(`[HTML Scraper] Network issue fetching HTML fallback for ${domain}:`, e?.message || e);
        }
      }
    }

    // Never present a bot-challenge page as if it were the real page.
    if (botWallError && formats.length === 0 && images.length === 0) {
      return NextResponse.json({ error: botWallError }, { status: 502 });
    }

    // Primary Thumbnail fallback
    if (!primaryThumbnail && images.length > 0) {
      primaryThumbnail = images[0].direct_url;
    } else if (!primaryThumbnail) {
      const ytId = extractYouTubeVideoId(url);
      if (ytId) {
        primaryThumbnail = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
        addImage(primaryThumbnail, 'YouTube Video Thumbnail');
      } else {
        const faviconUrl = `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;
        addImage(faviconUrl, 'Website Favicon / Icon');
        primaryThumbnail = faviconUrl;
      }
    }

    if (formats.length > 0) {
      security.category = 'media_stream';
    }

    return guardedJsonResponse(
      {
        title,
        description,
        extracted_text: extractedText || 'No extra text content extracted.',
        thumbnail: primaryThumbnail,
        duration: null,
        uploader,
        site_name: formats.length > 0 ? (site_name || `${domain} Media`) : site_name,
        formats,
        images,
        security,
      },
      url,
      fetchedHtmlForGuard
    );
  } catch (err: any) {
    return NextResponse.json({
      title: 'Web Media Asset',
      description: 'Extracted via Web Fallback',
      extracted_text: 'Fallback media details.',
      formats: [],
      images: [],
      security: {
        is_safe: true,
        risk_level: 'safe',
        domain: 'web',
        protocol: 'https',
        category: 'web_page',
        warnings: [],
      },
    });
  }
}

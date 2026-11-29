import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const TARGET_URL = process.env.TARGET_URL || 'https://giovang.baby';
const LIVE_JSON_URL =
  process.env.LIVE_JSON_URL ||
  'https://live-api.keonhacaitp.one/storage/livestream/live.json';

const MAX_MATCHES_TO_VISIT = Number(process.env.MAX_MATCHES || 20);
const MAX_TOTAL_RUNTIME_MS = Number(process.env.MAX_RUNTIME_MS || 180000);
const GOTO_TIMEOUT_MS = Number(process.env.GOTO_TIMEOUT_MS || 18000);
const SETTLE_WAIT_MS = Number(process.env.SETTLE_WAIT_MS || 1800);

const FOOTBALL_KEYWORDS = [
  'football',
  'bong da',
  'world cup',
  'k-league',
  'v-league',
  'premier league',
  'ngoai hang anh',
  'la liga',
  'serie a',
  'bundesliga',
  'ligue 1',
  'champions league',
  'hang nhat anh',
  'hiep',
  'soi keo',
  'iran',
  'philippines',
  'incheon',
  'thanh hoa',
  'binh phuoc',
];

const EXCLUDE_KEYWORDS = [
  'major',
  'esport',
  'cs2',
  'counter-strike',
  'bong chuyen',
  'volleyball',
  'sultanlar',
  'swiss round',
  'stream a',
  'stream b',
];

const PLAYER_SELECTORS = [
  'video',
  'iframe',
  '.jwplayer',
  '.vjs-tech',
  'button[class*="play"]',
];

function log(level, message, extra = null) {
  const ts = new Date().toISOString();
  if (extra !== null) {
    console.log(`[${ts}] [${level}] ${message}`, extra);
  } else {
    console.log(`[${ts}] [${level}] ${message}`);
  }
}

function slugify(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeText(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanLabel(text = '') {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/,/g, ' -')
    .trim();
}

function cleanTeamName(name = '') {
  return cleanLabel(name)
    .replace(/\?/g, '')
    .replace(/\b(soi kèo|cược ngay|live|hot)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCasterName(item) {
  const candidates = [
    item?.caster?.name,
    item?.caster?.nickname,
    item?.blv?.name,
    item?.commentator?.name,
    item?.blv,
    item?.caster_name,
    item?.commentator,
    item?.streamer?.name,
    item?.streamer,
  ];
  for (const c of candidates) {
    const cleaned = cleanLabel(typeof c === 'string' ? c : c?.title || '');
    if (cleaned) return cleaned;
  }
  return 'Chưa rõ BLV';
}

function extractMatchListFromPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.response)) return payload.response;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.matches)) return payload.matches;
  if (Array.isArray(payload?.list)) return payload.list;
  if (payload?.data && Array.isArray(payload.data.response)) return payload.data.response;
  if (payload?.data && Array.isArray(payload.data.matches)) return payload.data.matches;
  return [];
}

function isFootballMatchItem(item) {
  const rawType = normalizeText(item?.type || item?.sport || item?.category || '');
  if (rawType) {
    if (
      rawType.includes('esport') ||
      rawType.includes('cs2') ||
      rawType.includes('volleyball') ||
      rawType.includes('bong chuyen')
    ) {
      return false;
    }
    if (rawType === 'football' || rawType.includes('bong da') || rawType.includes('soccer')) {
      return true;
    }
  }
  const combined = normalizeText(
    `${item?.league?.title || item?.league_name || ''} ${item?.teams?.home?.name || item?.home_team || ''} ${item?.teams?.away?.name || item?.away_team || ''}`
  );
  if (EXCLUDE_KEYWORDS.some((k) => combined.includes(normalizeText(k)))) {
    return false;
  }
  return FOOTBALL_KEYWORDS.some((k) => combined.includes(normalizeText(k)));
}

function isLiveMatchItem(item) {
  return (
    item?.is_live === true ||
    item?.live === true ||
    ['LIVE', 'ONGOING', 'IN_PLAY', 'INPLAY'].includes(
      String(item?.status_code || item?.status || '').toUpperCase()
    )
  );
}

function formatDateTimeOrder(rawDate = '', rawTime = '') {
  let datePart = '';
  const dMatch = String(rawDate || '').match(/^(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?/);
  if (dMatch) {
    datePart = `${dMatch[1].padStart(2, '0')}/${dMatch[2].padStart(2, '0')}`;
  }

  let timePart = '';
  const tMatch = String(rawTime || '').match(/^(\d{1,2}:\d{2})/);
  if (tMatch) {
    timePart = tMatch[1].padStart(5, '0');
  }

  if (datePart && timePart) return `${datePart} ${timePart}`;
  if (datePart) return datePart;
  if (timePart) return timePart;
  return 'Chưa rõ giờ';
}

function buildOrderedMatchTitle(item) {
  const dateTime = formatDateTimeOrder(
    item?.date || item?.day_month || item?.match_date || '',
    item?.time || item?.match_time || ''
  );
  const home = cleanTeamName(item?.teams?.home?.name || item?.home_name || item?.homeTeam || '');
  const away = cleanTeamName(item?.teams?.away?.name || item?.away_name || item?.awayTeam || '');
  const caster = extractCasterName(item);

  let matchName = '';
  if (home && away) {
    matchName =
      normalizeText(home) === normalizeText(away) ? home : `${home} vs ${away}`;
  } else {
    matchName =
      home ||
      away ||
      cleanLabel(item?.title || item?.match_title || item?.league?.title || '') ||
      'Trận bóng đá';
  }

  return `${dateTime} - ${matchName} - ${caster}`;
}

function isM3u8Url(urlStr = '') {
  return /\.m3u8(\?|$)/i.test(urlStr);
}

function isLikelyApi(urlStr = '', resourceType = '') {
  if (!['fetch', 'xhr'].includes(resourceType)) return false;
  const lower = urlStr.toLowerCase();
  if (isM3u8Url(lower) || lower.includes('.ts')) return false;
  return (
    lower.includes('/api') ||
    lower.includes('live.json') ||
    lower.includes('match') ||
    lower.includes('live') ||
    lower.includes('stream') ||
    lower.includes('fixture') ||
    lower.includes('event')
  );
}

function formatDayMonthSlug(rawDate = '') {
  const m = String(rawDate || '').match(/^(\d{1,2})[-/](\d{1,2})/);
  if (!m) return '';
  return `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function buildFootballMatchList(payload, baseUrl) {
  const list = extractMatchListFromPayload(payload);
  const origin = new URL(baseUrl).origin;
  const matches = [];
  const seenKeys = new Set();

  const sorted = [...list].sort((a, b) => {
    const aLive = isLiveMatchItem(a) ? 0 : 1;
    const bLive = isLiveMatchItem(b) ? 0 : 1;
    return aLive - bLive;
  });

  for (let idx = 0; idx < sorted.length; idx++) {
    const item = sorted[idx];
    if (!isFootballMatchItem(item)) continue;

    const homeName = item?.teams?.home?.name || item?.home_name || item?.homeTeam || '';
    const awayName = item?.teams?.away?.name || item?.away_name || item?.awayTeam || '';
    const homeSlug = item?.teams?.home?.slug || slugify(homeName);
    const awaySlug = item?.teams?.away?.slug || slugify(awayName);
    const dm = formatDayMonthSlug(item?.date || item?.day_month || item?.match_date || '');
    const id = String(item?.id || item?.match_id || `idx-${idx + 1}`).trim();
    const title = buildOrderedMatchTitle(item);
    const isLive = isLiveMatchItem(item);
    const tabName = isLive ? 'Đang Diễn Ra' : 'Sắp Diễn Ra';

    const directUrl =
      item?.url ||
      item?.match_url ||
      item?.link ||
      (homeSlug && awaySlug && dm && item?.id
        ? `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${dm}-${item.id}`
        : homeSlug && awaySlug && item?.id
        ? `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${item.id}`
        : baseUrl);

    const matchUrl = directUrl.startsWith('http')
      ? directUrl
      : `${origin}${directUrl.startsWith('/') ? '' : '/'}${directUrl}`;

    const dedupKey = `${id}|${title}`;
    if (!seenKeys.has(dedupKey)) {
      seenKeys.add(dedupKey);
      matches.push({
        url: matchUrl,
        title,
        id,
        isLive,
        tabName,
      });
    }
  }

  return matches;
}

function buildM3uContent(entries, fallbackUserAgent) {
  const lines = ['#EXTM3U'];
  for (const item of entries) {
    const title = cleanLabel(item.title || 'Chưa rõ giờ - Trận bóng đá - Chưa rõ BLV');
    const groupTitle = item.isLive ? 'Bóng đá - Đang Diễn Ra' : 'Bóng đá - Sắp Diễn Ra';
    const ua = item.headers?.['user-agent'] || fallbackUserAgent;
    const referer = item.headers?.referer;
    const origin = item.headers?.origin;

    lines.push(`#EXTINF:-1 group-title="${groupTitle}",${title}`);
    if (ua) lines.push(`#EXTVLCOPT:http-user-agent=${ua}`);
    if (referer) lines.push(`#EXTVLCOPT:http-referrer=${referer}`);
    if (origin) lines.push(`#EXTHTTP:{"origin":"${origin}"}`);
    lines.push(item.url);
  }
  return `${lines.join('\n')}\n`;
}

async function fetchLiveJsonReliably(context, page, url) {
  // 1. Thử fetch qua context.request của Playwright
  try {
    const res = await context.request.get(url, { timeout: 12000 });
    if (res.ok()) {
      const json = await res.json();
      if (extractMatchListFromPayload(json).length > 0) {
        log('INFO', `Lấy dữ liệu thành công từ LIVE_JSON_URL qua context.request: ${url}`);
        return json;
      }
    }
  } catch (err) {
    log('WARN', `context.request lỗi khi đọc live.json: ${err.message}`);
  }

  // 2. Thử fetch trực tiếp trong ngữ cảnh trang web
  try {
    const json = await page.evaluate(async (targetApiUrl) => {
      const resp = await fetch(targetApiUrl, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    }, url);
    if (extractMatchListFromPayload(json).length > 0) {
      log('INFO', `Lấy dữ liệu thành công từ LIVE_JSON_URL qua page.fetch: ${url}`);
      return json;
    }
  } catch (err) {
    log('WARN', `page.fetch lỗi khi đọc live.json: ${err.message}`);
  }

  // 3. Thử fetch bằng Node fetch mặc định
  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: TARGET_URL,
      },
    });
    if (resp.ok) {
      const json = await resp.json();
      if (extractMatchListFromPayload(json).length > 0) {
        log('INFO', `Lấy dữ liệu thành công từ LIVE_JSON_URL qua Node fetch: ${url}`);
        return json;
      }
    }
  } catch (err) {
    log('WARN', `Node fetch lỗi khi đọc live.json: ${err.message}`);
  }

  return null;
}

async function main() {
  const startTime = Date.now();
  const isDeadlineReached = () => Date.now() - startTime >= MAX_TOTAL_RUNTIME_MS;

  log(
    'INFO',
    `Bắt đầu chạy bot (lấy live.json tin cậy + tránh xuất file rỗng). Target URL: ${TARGET_URL}`
  );

  const deviceConfig = devices['iPhone 14'] || {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  };

  const apiMap = new Map();
  const streamByMatchId = new Map();
  const iframeSet = new Set();
  const scannedMatchesLog = [];
  let activeMatchId = null;
  let activeMatchMeta = null;
  let liveJsonPayload = null;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ...deviceConfig,
    ignoreHTTPSErrors: true,
  });

  await context.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (['image', 'font', 'media'].includes(type)) {
      return route.abort().catch(() => {});
    }
    return route.continue().catch(() => {});
  });

  const recordStreamForActiveMatch = (url, headers = {}, pageUrl = '') => {
    if (!isM3u8Url(url)) return;
    if (!activeMatchId || !activeMatchMeta) return;

    const existing = streamByMatchId.get(activeMatchId);
    if (!existing || !isM3u8Url(existing.url)) {
      streamByMatchId.set(activeMatchId, {
        matchId: activeMatchId,
        title: activeMatchMeta.title,
        isLive: activeMatchMeta.isLive,
        tabName: activeMatchMeta.tabName,
        url,
        isFallbackWebLink: false,
        headers: {
          'user-agent': headers['user-agent'] || deviceConfig.userAgent,
          referer: headers['referer'] || pageUrl || activeMatchMeta.url || TARGET_URL,
          origin: headers['origin'] || new URL(TARGET_URL).origin,
        },
      });
      log('M3U8', `[${activeMatchMeta.title}] Bắt được luồng .m3u8: ${url}`);
    }
  };

  const attachListeners = (page) => {
    page.setDefaultTimeout(GOTO_TIMEOUT_MS);

    page.on('request', (req) => {
      const url = req.url();
      const type = req.resourceType();
      const headers = req.headers();

      if (isLikelyApi(url, type) && !apiMap.has(url)) {
        apiMap.set(url, {
          url,
          method: req.method(),
          resourceType: type,
          status: null,
        });
      }

      if ((type === 'subframe' || url.includes('embed') || url.includes('player')) && !iframeSet.has(url)) {
        iframeSet.add(url);
      }

      recordStreamForActiveMatch(url, headers, page.url());
    });

    page.on('response', async (res) => {
      const url = res.url();
      if (apiMap.has(url)) {
        apiMap.get(url).status = res.status();
      }

      recordStreamForActiveMatch(url, res.request().headers(), page.url());

      if (url.includes('live.json') && res.ok()) {
        try {
          const jsonData = await res.json();
          if (extractMatchListFromPayload(jsonData).length > 0) {
            liveJsonPayload = jsonData;
            log('INFO', `Bắt được live.json từ response trình duyệt (${url}).`);
          }
        } catch (err) {
          log('WARN', `Không parse được JSON từ response live.json: ${err.message}`);
        }
      }
    });
  };

  context.on('page', (newPage) => {
    attachListeners(newPage);
  });

  const page = await context.newPage();
  attachListeners(page);

  async function fastInteractPlayer(targetPage) {
    for (const pSel of PLAYER_SELECTORS) {
      if (isDeadlineReached()) break;
      const loc = targetPage.locator(pSel).first();
      const count = await targetPage.locator(pSel).count().catch(() => 0);
      if (count > 0) {
        await loc.click({ timeout: 1200, force: true }).catch(() => {});
        await targetPage.waitForTimeout(400);
        if (activeMatchId && streamByMatchId.has(activeMatchId)) break;
      }
    }

    for (const fr of targetPage.frames()) {
      const fUrl = fr.url();
      if (fUrl && fUrl !== 'about:blank' && !iframeSet.has(fUrl)) {
        iframeSet.add(fUrl);
      }
    }
  }

  try {
    log('INFO', 'Đang mở trang chính...');
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS }).catch((err) => {
      log('WARN', `Trang chính tải chậm/lỗi: ${err.message}`);
    });
    await page.waitForTimeout(2500);

    // Luôn đảm bảo có dữ liệu liveJsonPayload tin cậy từ LIVE_JSON_URL nếu response chưa bắt kịp
    if (!liveJsonPayload || extractMatchListFromPayload(liveJsonPayload).length === 0) {
      liveJsonPayload = await fetchLiveJsonReliably(context, page, LIVE_JSON_URL);
    }

    let allFootballMatches = buildFootballMatchList(liveJsonPayload, TARGET_URL).slice(
      0,
      MAX_MATCHES_TO_VISIT
    );

    // Dự phòng cuối cùng nếu API không trả danh sách: lấy link trực tiếp từ DOM trang chủ
    if (allFootballMatches.length === 0) {
      log('WARN', 'API không trả danh sách trận, quét link dự phòng từ DOM trang chủ...');
      const domLinks = await page.evaluate((originUrl) => {
        const anchors = Array.from(document.querySelectorAll('a[href]'));
        const results = [];
        const seen = new Set();
        for (const a of anchors) {
          const href = a.getAttribute('href') || '';
          const text = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
          if (!href || !text || text.length < 4 || text.length > 160) continue;
          const full = href.startsWith('http')
            ? href
            : `${originUrl}${href.startsWith('/') ? '' : '/'}${href}`;
          if (seen.has(full)) continue;
          if (/truc-tiep|match|live|bong-da/i.test(full) || /vs/i.test(text)) {
            seen.add(full);
            results.push({ url: full, title: text });
          }
        }
        return results.slice(0, 15);
      }, new URL(TARGET_URL).origin);

      allFootballMatches = domLinks.map((d, i) => ({
        id: `dom-${i + 1}`,
        title: `Chưa rõ giờ - ${cleanLabel(d.title)} - Chưa rõ BLV`,
        url: d.url,
        isLive: true,
        tabName: 'Đang Diễn Ra',
      }));
    }

    log(
      'INFO',
      `Tổng số trận bóng đá sẽ xử lý (Đang Diễn Ra + Sắp Diễn Ra): ${allFootballMatches.length}`
    );

    for (const match of allFootballMatches) {
      if (isDeadlineReached()) {
        log('WARN', 'Đã chạm giới hạn thời gian chạy an toàn, dừng duyệt thêm để xuất file kịp lúc.');
        break;
      }

      activeMatchId = match.id;
      activeMatchMeta = match;

      log('MATCH', `[${match.tabName}] Đang mở: "${match.title}" -> ${match.url}`);
      try {
        await page.goto(match.url, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS });
        await page.waitForTimeout(SETTLE_WAIT_MS);
        await fastInteractPlayer(page);
      } catch (err) {
        log('WARN', `Lỗi/timeout khi mở trận "${match.title}": ${err.message}`);
      }

      const hasRealStream = streamByMatchId.has(match.id);
      if (!hasRealStream) {
        streamByMatchId.set(match.id, {
          matchId: match.id,
          title: match.title,
          isLive: match.isLive,
          tabName: match.tabName,
          url: match.url,
          isFallbackWebLink: true,
          headers: {
            'user-agent': deviceConfig.userAgent,
            referer: TARGET_URL,
            origin: new URL(TARGET_URL).origin,
          },
        });
      }

      scannedMatchesLog.push({
        id: match.id,
        title: match.title,
        tabName: match.tabName,
        isLive: match.isLive,
        url: match.url,
        hasM3u8Stream: hasRealStream,
        assignedUrl: streamByMatchId.get(match.id).url,
      });
    }

    activeMatchId = null;
    activeMatchMeta = null;
  } catch (err) {
    log('ERROR', `Lỗi trong quá trình chạy bot: ${err.message}`);
  } finally {
    await browser.close().catch(() => {});
    log('INFO', 'Đã đóng trình duyệt.');
  }

  const apiEndpoints = Array.from(apiMap.values());
  const playlistEntries = Array.from(streamByMatchId.values());
  const m3u8OnlyCount = playlistEntries.filter((e) => !e.isFallbackWebLink).length;
  const fallbackCount = playlistEntries.filter((e) => e.isFallbackWebLink).length;
  const iframes = Array.from(iframeSet);

  log(
    'SUMMARY',
    `Hoàn tất: ${playlistEntries.length} trận (${m3u8OnlyCount} có .m3u8, ${fallbackCount} gán tạm web link).`
  );

  const outputDir = path.resolve('output');
  await fs.mkdir(outputDir, { recursive: true });

  const resultPayload = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startTime,
    targetUrl: TARGET_URL,
    liveJsonUrl: LIVE_JSON_URL,
    filterMode: 'football_reliable_live_json_with_fallback',
    totalEntries: playlistEntries.length,
    m3u8StreamCount: m3u8OnlyCount,
    fallbackWebLinkCount: fallbackCount,
    apiCount: apiEndpoints.length,
    iframeCount: iframes.length,
    scannedMatches: scannedMatchesLog,
    apiEndpoints,
    iframes,
    entries: playlistEntries,
  };

  const m3uContent = buildM3uContent(playlistEntries, deviceConfig.userAgent);

  await fs.writeFile(
    path.join(outputDir, 'result.json'),
    JSON.stringify(resultPayload, null, 2),
    'utf8'
  );
  await fs.writeFile(path.join(outputDir, 'matches.m3u'), m3uContent, 'utf8');
  await fs.writeFile(path.resolve('matches.m3u'), m3uContent, 'utf8');

  log('INFO', 'Đã ghi xong output/result.json, output/matches.m3u và matches.m3u.');
}

main().catch((err) => {
  log('FATAL', err.stack || err.message);
  process.exit(1);
});

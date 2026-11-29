import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const TARGET_URL = process.env.TARGET_URL || 'https://giovang.baby';
const LIVE_JSON_URL =
  process.env.LIVE_JSON_URL ||
  'https://live-api.keonhacaitp.one/storage/livestream/live.json';

const MAX_MATCHES_TO_VISIT = Number(process.env.MAX_MATCHES || 50);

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

const CLICKABLE_SELECTOR = [
  'a',
  'button',
  '[role="button"]',
  '[onclick]',
  '[class*="match"]',
  '[class*="live"]',
  '[class*="item"]',
  '[class*="card"]',
].join(', ');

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
  ];
  for (const c of candidates) {
    const cleaned = cleanLabel(typeof c === 'string' ? c : c?.title || '');
    if (cleaned) return cleaned;
  }
  return 'Chưa rõ BLV';
}

function isFootballMatchItem(item) {
  const rawType = normalizeText(item?.type || '');
  if (rawType) {
    return rawType === 'football' || rawType.includes('bong da');
  }
  const combined = normalizeText(
    `${item?.league?.title || ''} ${item?.teams?.home?.name || ''} ${item?.teams?.away?.name || ''}`
  );
  if (EXCLUDE_KEYWORDS.some((k) => combined.includes(normalizeText(k)))) {
    return false;
  }
  return FOOTBALL_KEYWORDS.some((k) => combined.includes(normalizeText(k)));
}

function isLiveMatchItem(item) {
  return item?.is_live === true || String(item?.status_code || '').toUpperCase() === 'LIVE';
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
  const dateTime = formatDateTimeOrder(item?.date || item?.day_month || '', item?.time || '');
  const home = cleanTeamName(item?.teams?.home?.name || '');
  const away = cleanTeamName(item?.teams?.away?.name || '');
  const caster = extractCasterName(item);

  let matchName = '';
  if (home && away) {
    matchName =
      normalizeText(home) === normalizeText(away) ? home : `${home} vs ${away}`;
  } else {
    matchName = home || away || cleanLabel(item?.league?.title || '') || 'Trận bóng đá';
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
  const list = Array.isArray(payload?.response) ? payload.response : [];
  const origin = new URL(baseUrl).origin;
  const matches = [];
  const seenUrls = new Set();

  const sorted = [...list].sort((a, b) => {
    const aLive = isLiveMatchItem(a) ? 0 : 1;
    const bLive = isLiveMatchItem(b) ? 0 : 1;
    return aLive - bLive;
  });

  for (const item of sorted) {
    if (!isFootballMatchItem(item)) continue;

    const homeSlug = item?.teams?.home?.slug || slugify(item?.teams?.home?.name || '');
    const awaySlug = item?.teams?.away?.slug || slugify(item?.teams?.away?.name || '');
    const dm = formatDayMonthSlug(item?.date || item?.day_month || '');
    const id = String(item?.id || '').trim();
    const title = buildOrderedMatchTitle(item);
    const isLive = isLiveMatchItem(item);
    const tabName = isLive ? 'Đang Diễn Ra' : 'Sắp Diễn Ra';

    if (homeSlug && awaySlug && dm && id) {
      const matchUrl = `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${dm}-${id}`;
      if (!seenUrls.has(matchUrl)) {
        seenUrls.add(matchUrl);
        matches.push({
          url: matchUrl,
          title,
          id,
          isLive,
          tabName,
        });
      }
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

async function main() {
  log(
    'INFO',
    `Bắt đầu chạy bot (Đang Diễn Ra + Sắp Diễn Ra, định dạng Ngày giờ - Tên trận - Tên BLV, gán tạm web link khi chưa có .m3u8). Target URL: ${TARGET_URL}`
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
    page.on('request', (req) => {
      const url = req.url();
      const type = req.resourceType();
      const headers = req.headers();

      if (isLikelyApi(url, type)) {
        if (!apiMap.has(url)) {
          apiMap.set(url, {
            url,
            method: req.method(),
            resourceType: type,
            status: null,
          });
          log('API', `Phát hiện API [${req.method()}]: ${url}`);
        }
      }

      if (type === 'subframe' || url.includes('embed') || url.includes('player')) {
        if (!iframeSet.has(url)) {
          iframeSet.add(url);
          log('IFRAME', `Phát hiện frame/player URL: ${url}`);
        }
      }

      recordStreamForActiveMatch(url, headers, page.url());
    });

    page.on('response', async (res) => {
      const url = res.url();
      if (apiMap.has(url)) {
        apiMap.get(url).status = res.status();
      }

      const reqHeaders = res.request().headers();
      recordStreamForActiveMatch(url, reqHeaders, page.url());

      if (url.includes('live.json') && res.ok()) {
        try {
          const jsonData = await res.json();
          liveJsonPayload = jsonData;
          const totalItems = Array.isArray(jsonData?.response) ? jsonData.response.length : 0;
          const footballItems = Array.isArray(jsonData?.response)
            ? jsonData.response.filter(isFootballMatchItem)
            : [];
          const liveFootballCount = footballItems.filter(isLiveMatchItem).length;
          const upcomingFootballCount = footballItems.length - liveFootballCount;
          log(
            'INFO',
            `Đã đọc live.json (${totalItems} tổng, ${footballItems.length} bóng đá: ${liveFootballCount} Đang Diễn Ra, ${upcomingFootballCount} Sắp Diễn Ra).`
          );
        } catch (err) {
          log('WARN', `Không parse được JSON từ live.json: ${err.message}`);
        }
      }
    });
  };

  context.on('page', (newPage) => {
    log('INFO', `Mở tab/page mới: ${newPage.url() || 'about:blank'}`);
    attachListeners(newPage);
  });

  const page = await context.newPage();
  attachListeners(page);

  async function scrollPageGradually(targetPage) {
    for (let step = 0; step < 5; step++) {
      await targetPage.evaluate(() => {
        window.scrollBy(0, Math.floor(window.innerHeight * 0.9));
      });
      await targetPage.waitForTimeout(700);
    }
    await targetPage.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await targetPage.waitForTimeout(500);
  }

  async function interactWithPlayer(targetPage, label) {
    for (const pSel of PLAYER_SELECTORS) {
      const loc = targetPage.locator(pSel).first();
      const count = await targetPage.locator(pSel).count().catch(() => 0);
      if (count > 0) {
        log('PLAYER', `[${label}] Tương tác selector "${pSel}" (số lượng: ${count})`);
        await loc.click({ timeout: 2500, force: true }).catch(() => {});
        await targetPage.waitForTimeout(1500);
      }
    }

    const frames = targetPage.frames();
    for (const fr of frames) {
      const fUrl = fr.url();
      if (fUrl && fUrl !== 'about:blank' && !iframeSet.has(fUrl)) {
        iframeSet.add(fUrl);
        log('IFRAME', `Frame đang hoạt động: ${fUrl}`);
      }
    }
  }

  async function clickTabByLabel(targetPage, labelText) {
    const exactLoc = targetPage
      .locator('button, a, div, span')
      .filter({ hasText: new RegExp(`^\\s*${labelText}\\s*$`, 'i') })
      .first();

    if ((await exactLoc.count().catch(() => 0)) > 0) {
      log('TAB', `Đang chuyển sang tab "${labelText}"...`);
      await exactLoc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      await exactLoc.click({ timeout: 4000, force: true }).catch(() => {});
      await targetPage.waitForTimeout(2500);
      return true;
    }

    const partialLoc = targetPage
      .locator('button, a, div, span')
      .filter({ hasText: new RegExp(labelText, 'i') })
      .first();

    if ((await partialLoc.count().catch(() => 0)) > 0) {
      log('TAB', `Đang chuyển sang tab chứa "${labelText}"...`);
      await partialLoc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      await partialLoc.click({ timeout: 4000, force: true }).catch(() => {});
      await targetPage.waitForTimeout(2500);
      return true;
    }

    log('TAB', `Không tìm thấy tab "${labelText}" trên trang.`);
    return false;
  }

  try {
    log('INFO', 'Đang mở trang chính...');
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    await scrollPageGradually(page);

    for (const tabLabel of ['Đang Diễn Ra', 'Sắp Diễn Ra']) {
      await clickTabByLabel(page, tabLabel);
      await scrollPageGradually(page);
    }

    const allFootballMatches = buildFootballMatchList(liveJsonPayload, TARGET_URL).slice(
      0,
      MAX_MATCHES_TO_VISIT
    );

    log(
      'INFO',
      `Tổng số trận bóng đá (Đang Diễn Ra + Sắp Diễn Ra) sẽ duyệt: ${allFootballMatches.length}`
    );

    for (const match of allFootballMatches) {
      activeMatchId = match.id;
      activeMatchMeta = match;

      log('MATCH', `[${match.tabName}] Đang mở: "${match.title}" -> ${match.url}`);
      try {
        await page.goto(match.url, { waitUntil: 'domcontentloaded', timeout: 35000 });
        await page.waitForTimeout(4000);
        await interactWithPlayer(page, match.id);
      } catch (err) {
        log('WARN', `Lỗi khi mở trận "${match.title}": ${err.message}`);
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
        log('FALLBACK', `[${match.title}] Chưa có luồng .m3u8, gán tạm web link: ${match.url}`);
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
    await browser.close();
    log('INFO', 'Đã đóng trình duyệt.');
  }

  const apiEndpoints = Array.from(apiMap.values());
  const playlistEntries = Array.from(streamByMatchId.values());
  const m3u8OnlyCount = playlistEntries.filter((e) => !e.isFallbackWebLink).length;
  const fallbackCount = playlistEntries.filter((e) => e.isFallbackWebLink).length;
  const iframes = Array.from(iframeSet);

  log('SUMMARY', `Tổng số trận đưa vào danh sách: ${playlistEntries.length} (${m3u8OnlyCount} có .m3u8, ${fallbackCount} gán tạm web link)`);
  for (const item of playlistEntries) {
    log('ENTRY', `  - ${item.title} -> ${item.url}`);
  }

  const outputDir = path.resolve('output');
  await fs.mkdir(outputDir, { recursive: true });

  const resultPayload = {
    generatedAt: new Date().toISOString(),
    targetUrl: TARGET_URL,
    liveJsonUrl: LIVE_JSON_URL,
    filterMode: 'football_ongoing_and_upcoming_with_fallback_web_link',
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

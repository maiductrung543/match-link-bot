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

function formatSchedulePrefix(rawDate = '', rawTime = '') {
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

  if (datePart && timePart) return `[${datePart} ${timePart}]`;
  if (datePart) return `[${datePart}]`;
  if (timePart) return `[${timePart}]`;
  return '';
}

function formatFootballMatchTitle(item) {
  const league = cleanLabel(item?.league?.title || '');
  const home = cleanLabel(item?.teams?.home?.name || '');
  const away = cleanLabel(item?.teams?.away?.name || '');
  const schedule = formatSchedulePrefix(item?.date || item?.day_month || '', item?.time || '');
  const isLive = isLiveMatchItem(item);
  const statusTag = isLive ? 'Đang Diễn Ra' : 'Sắp Diễn Ra';

  let teamsPart = '';
  if (home && away) {
    teamsPart =
      normalizeText(home) === normalizeText(away) ? home : `${home} vs ${away}`;
  } else {
    teamsPart = home || away || 'Chưa rõ hai đội';
  }

  let mainName = teamsPart;
  if (league && !normalizeText(teamsPart).includes(normalizeText(league))) {
    mainName = `${league}: ${teamsPart}`;
  }

  const prefix = schedule ? `${schedule} ` : '';
  return `${prefix}${mainName} (${statusTag})`.trim();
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
    const title = formatFootballMatchTitle(item);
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

function buildM3uContent(streams, fallbackUserAgent) {
  const lines = ['#EXTM3U'];
  for (const item of streams) {
    const title = cleanLabel(item.title || 'Bóng đá');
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
    `Bắt đầu chạy bot (quét cả tab Đang Diễn Ra và Sắp Diễn Ra). Target URL: ${TARGET_URL}`
  );
  const deviceConfig = devices['iPhone 14'] || {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  };

  const apiMap = new Map();
  const streamMap = new Map();
  const iframeSet = new Set();
  const scannedMatchesLog = [];
  let currentMatchMeta = { title: 'Bóng đá', isLive: true, tabName: 'Đang Diễn Ra' };
  let liveJsonPayload = null;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ...deviceConfig,
    ignoreHTTPSErrors: true,
  });

  const resolveTitle = (fallback = 'Bóng đá') => {
    const chosen = currentMatchMeta?.title || fallback;
    const cleaned = cleanLabel(chosen);
    if (!cleaned || /^live$/i.test(cleaned) || /^bóng đá live$/i.test(cleaned)) {
      return fallback;
    }
    return cleaned;
  };

  const recordStream = (url, headers = {}, pageUrl = '') => {
    if (!isM3u8Url(url)) return;
    const resolvedTitle = resolveTitle('Bóng đá');

    if (!streamMap.has(url)) {
      streamMap.set(url, {
        url,
        title: resolvedTitle,
        isLive: Boolean(currentMatchMeta?.isLive),
        tabName: currentMatchMeta?.tabName || 'Đang Diễn Ra',
        headers: {
          'user-agent': headers['user-agent'] || deviceConfig.userAgent,
          referer: headers['referer'] || pageUrl || TARGET_URL,
          origin: headers['origin'] || new URL(TARGET_URL).origin,
        },
      });
      log('M3U8', `Bắt được luồng .m3u8 (${resolvedTitle}): ${url}`);
    } else {
      const existing = streamMap.get(url);
      if (
        (existing.title === 'Bóng đá' || existing.title.startsWith('LIVE')) &&
        resolvedTitle !== 'Bóng đá'
      ) {
        existing.title = resolvedTitle;
        existing.isLive = Boolean(currentMatchMeta?.isLive);
        existing.tabName = currentMatchMeta?.tabName || existing.tabName;
      }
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

      recordStream(url, headers, page.url());
    });

    page.on('response', async (res) => {
      const url = res.url();
      if (apiMap.has(url)) {
        apiMap.get(url).status = res.status();
      }

      const reqHeaders = res.request().headers();
      recordStream(url, reqHeaders, page.url());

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
    const tabLoc = targetPage
      .locator('button, a, div, span')
      .filter({ hasText: new RegExp(`^\\s*${labelText}\\s*$`, 'i') })
      .first();

    const count = await tabLoc.count().catch(() => 0);
    if (count > 0) {
      log('TAB', `Đang chuyển sang tab "${labelText}"...`);
      await tabLoc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      await tabLoc.click({ timeout: 4000, force: true }).catch(() => {});
      await targetPage.waitForTimeout(2500);
      return true;
    }

    const partialLoc = targetPage
      .locator('button, a, div, span')
      .filter({ hasText: new RegExp(labelText, 'i') })
      .first();
    const partialCount = await partialLoc.count().catch(() => 0);
    if (partialCount > 0) {
      log('TAB', `Đang chuyển sang tab chứa "${labelText}"...`);
      await partialLoc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      await partialLoc.click({ timeout: 4000, force: true }).catch(() => {});
      await targetPage.waitForTimeout(2500);
      return true;
    }

    log('TAB', `Không tìm thấy nút tab "${labelText}" trên trang hiện tại.`);
    return false;
  }

  async function scanFootballElementsOnCurrentTab(targetPage, tabName) {
    const candidates = await targetPage.evaluate(
      ({ selector, includeKeywords, excludeKeywords }) => {
        const norm = (s) =>
          (s || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/\p{Diacritic}/gu, '')
            .replace(/đ/g, 'd')
            .replace(/\s+/g, ' ')
            .trim();

        const inc = includeKeywords.map(norm);
        const exc = excludeKeywords.map(norm);
        const els = Array.from(document.querySelectorAll(selector));
        const seenTexts = new Set();
        const result = [];

        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;

          const rawText = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          const nText = norm(rawText);
          if (!nText || nText.length > 220) continue;
          if (exc.some((k) => nText.includes(k))) continue;
          if (!inc.some((k) => nText.includes(k))) continue;
          if (seenTexts.has(nText)) continue;

          seenTexts.add(nText);
          result.push({ index: i, text: rawText });
        }
        return result.slice(0, 20);
      },
      {
        selector: CLICKABLE_SELECTOR,
        includeKeywords: FOOTBALL_KEYWORDS,
        excludeKeywords: EXCLUDE_KEYWORDS,
      }
    );

    log('INFO', `[Tab ${tabName}] Tìm thấy ${candidates.length} mục bóng đá có thể bấm.`);

    for (const item of candidates) {
      const cleanedText = cleanLabel(item.text).slice(0, 100);
      const isLive = tabName === 'Đang Diễn Ra';
      const formattedLabel = `${cleanedText} (${tabName})`;
      currentMatchMeta = { title: formattedLabel, isLive, tabName };
      log('CLICK', `[Tab ${tabName}] Đang bấm vào mục: "${formattedLabel}"`);
      try {
        const targetEl = targetPage.locator(CLICKABLE_SELECTOR).nth(item.index);
        await targetEl.scrollIntoViewIfNeeded({ timeout: 3000 });
        await targetEl.click({ timeout: 4000, force: true });
        await targetPage.waitForTimeout(2500);
        await interactWithPlayer(targetPage, `CLICK-${tabName}`);
      } catch (err) {
        log('WARN', `Không click được mục "${formattedLabel}": ${err.message}`);
      }
    }
  }

  try {
    log('INFO', 'Đang mở trang chính...');
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    log('INFO', `Đã tải trang: ${page.url()} | Tiêu đề: ${await page.title()}`);

    const allFootballMatches = buildFootballMatchList(liveJsonPayload, TARGET_URL).slice(
      0,
      MAX_MATCHES_TO_VISIT
    );

    log(
      'INFO',
      `Tổng số trận bóng đá sẽ mở trực tiếp (Đang Diễn Ra + Sắp Diễn Ra): ${allFootballMatches.length}`
    );

    for (const match of allFootballMatches) {
      currentMatchMeta = {
        title: match.title,
        isLive: match.isLive,
        tabName: match.tabName,
      };
      const streamsBefore = streamMap.size;
      log('MATCH', `[${match.tabName}] Đang mở trận: "${match.title}" -> ${match.url}`);
      try {
        await page.goto(match.url, { waitUntil: 'domcontentloaded', timeout: 35000 });
        await page.waitForTimeout(4000);
        await interactWithPlayer(page, match.id);
      } catch (err) {
        log('WARN', `Lỗi khi mở trận "${match.title}": ${err.message}`);
      }
      const capturedCount = streamMap.size - streamsBefore;
      scannedMatchesLog.push({
        id: match.id,
        title: match.title,
        tabName: match.tabName,
        isLive: match.isLive,
        url: match.url,
        capturedStreamCount: capturedCount,
      });
    }

    for (const tabLabel of ['Đang Diễn Ra', 'Sắp Diễn Ra']) {
      log('INFO', `Quay lại trang chính để quét tab "${tabLabel}"...`);
      await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(3500);
      await clickTabByLabel(page, tabLabel);
      await scanFootballElementsOnCurrentTab(page, tabLabel);
    }

    await page.waitForTimeout(3000);
  } catch (err) {
    log('ERROR', `Lỗi trong quá trình chạy bot: ${err.message}`);
  } finally {
    await browser.close();
    log('INFO', 'Đã đóng trình duyệt.');
  }

  const apiEndpoints = Array.from(apiMap.values());
  const m3u8Streams = Array.from(streamMap.values());
  const iframes = Array.from(iframeSet);

  log('SUMMARY', `Tổng số API bắt được: ${apiEndpoints.length}`);
  for (const api of apiEndpoints) {
    log('API_LIST', `  - [${api.status ?? 'N/A'}] ${api.method} ${api.url}`);
  }

  log('SUMMARY', `Tổng số frame/player URL bắt được: ${iframes.length}`);
  for (const frUrl of iframes) {
    log('IFRAME_LIST', `  - ${frUrl}`);
  }

  log('SUMMARY', `Tổng số luồng .m3u8 bóng đá bắt được: ${m3u8Streams.length}`);
  for (const st of m3u8Streams) {
    log('M3U8_LIST', `  - ${st.title} -> ${st.url}`);
  }

  const outputDir = path.resolve('output');
  await fs.mkdir(outputDir, { recursive: true });

  const resultPayload = {
    generatedAt: new Date().toISOString(),
    targetUrl: TARGET_URL,
    liveJsonUrl: LIVE_JSON_URL,
    filterMode: 'football_ongoing_and_upcoming_with_schedule_and_teams',
    apiCount: apiEndpoints.length,
    iframeCount: iframes.length,
    streamCount: m3u8Streams.length,
    scannedMatchesCount: scannedMatchesLog.length,
    scannedMatches: scannedMatchesLog,
    apiEndpoints,
    iframes,
    m3u8Streams,
  };

  const m3uContent = buildM3uContent(m3u8Streams, deviceConfig.userAgent);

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

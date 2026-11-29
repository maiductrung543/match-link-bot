import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const TARGET_URL = process.env.TARGET_URL || 'https://giovang.baby';
const LIVE_JSON_URL =
  process.env.LIVE_JSON_URL ||
  'https://live-api.keonhacaitp.one/storage/livestream/live.json';

const MAX_MATCHES_TO_VISIT = Number(process.env.MAX_MATCHES || 25);
const MAX_TOTAL_RUNTIME_MS = Number(process.env.MAX_RUNTIME_MS || 180000);
const GOTO_TIMEOUT_MS = Number(process.env.GOTO_TIMEOUT_MS || 18000);
const SETTLE_WAIT_MS = Number(process.env.SETTLE_WAIT_MS || 2400);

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
  '[class*="play"]',
];

function log(level, message, extra = null) {
  const ts = new Date().toISOString();
  if (extra !== null) {
    console.log(`[${ts}] [${level}] ${message}`, extra);
  } else {
    console.log(`[${ts}] [${level}] ${message}`);
  }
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

function extractM3u8FromText(text = '') {
  if (!text || typeof text !== 'string') return [];
  const matches = text.match(/https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?/gi) || [];
  return Array.from(new Set(matches));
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

function resolveMatchUrlFromApiItem(item, baseUrl, domLinksById) {
  const origin = new URL(baseUrl).origin;
  const id = String(item?.id || item?.match_id || '').trim();

  // 1. Ưu tiên link trực tiếp có sẵn trong dữ liệu API
  const rawUrl =
    item?.url ||
    item?.match_url ||
    item?.link ||
    item?.web_url ||
    item?.stream_url ||
    '';
  if (typeof rawUrl === 'string' && rawUrl.trim() && !isM3u8Url(rawUrl)) {
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('http')) return trimmed;
    return `${origin}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  }

  // 2. Đối chiếu link thật đã bắt được từ DOM (<a> có chứa id hoặc tên đội)
  if (id && domLinksById.has(id)) {
    return domLinksById.get(id);
  }

  const homeNorm = normalizeText(item?.teams?.home?.name || item?.home_name || '');
  const awayNorm = normalizeText(item?.teams?.away?.name || item?.away_name || '');
  for (const [, candidate] of domLinksById.entries()) {
    const cNorm = normalizeText(candidate.href);
    if (homeNorm && awayNorm && cNorm.includes(homeNorm.split(' ')[0]) && cNorm.includes(awayNorm.split(' ')[0])) {
      return candidate.href;
    }
  }

  return '';
}

function buildFootballMatchList(payload, baseUrl, domLinksById = new Map()) {
  const list = extractMatchListFromPayload(payload);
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

    const id = String(item?.id || item?.match_id || `api-${idx + 1}`).trim();
    const title = buildOrderedMatchTitle(item);
    const isLive = isLiveMatchItem(item);
    const tabName = isLive ? 'Đang Diễn Ra' : 'Sắp Diễn Ra';
    const matchUrl = resolveMatchUrlFromApiItem(item, baseUrl, domLinksById);

    const dedupKey = `${id}|${title}`;
    if (!seenKeys.has(dedupKey)) {
      seenKeys.add(dedupKey);
      matches.push({
        id,
        title,
        isLive,
        tabName,
        url: matchUrl || '',
      });
    }
  }

  return matches;
}

function buildM3uContent(m3u8Entries, fallbackUserAgent) {
  const lines = ['#EXTM3U'];
  for (const item of m3u8Entries) {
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

async function collectDomMatchLinks(targetPage, baseUrl) {
  const origin = new URL(baseUrl).origin;
  return await targetPage.evaluate((originStr) => {
    const anchors = Array.from(document.querySelectorAll('a[href]'));
    const items = [];
    const seen = new Set();

    for (const a of anchors) {
      const rawHref = (a.getAttribute('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;
      if (/\.m3u8(\?|$)/i.test(rawHref)) continue;

      let fullUrl = '';
      try {
        fullUrl = new URL(rawHref, originStr).href;
      } catch {
        continue;
      }

      const u = new URL(fullUrl);
      if (u.origin !== originStr) continue;
      if (u.pathname === '/' || u.pathname.length < 3) continue;

      const text = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
      const idMatch = fullUrl.match(/[-/](\d+)(?:[/?#]|$)/);
      const id = idMatch ? idMatch[1] : '';

      if (!seen.has(fullUrl)) {
        seen.add(fullUrl);
        items.push({ id, href: fullUrl, text });
      }
    }
    return items;
  }, origin);
}

async function main() {
  const startTime = Date.now();
  const isDeadlineReached = () => Date.now() - startTime >= MAX_TOTAL_RUNTIME_MS;

  log(
    'INFO',
    `Bắt đầu chạy bot (ưu tiên bắt .m3u8 thật + lấy đúng link trang trận từ dữ liệu/DOM). Target URL: ${TARGET_URL}`
  );

  const deviceConfig = devices['iPhone 14'] || {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  };

  const apiMap = new Map();
  // Lưu theo URL .m3u8 để tránh trùng link stream và giữ đúng metadata của trận bắt được
  const m3u8ByUrl = new Map();
  const iframeSet = new Set();
  const scannedMatchesLog = [];
  let activeMatch = null;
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

  const recordRealM3u8 = (streamUrl, headers = {}, pageUrl = '') => {
    if (!isM3u8Url(streamUrl)) return;
    const cleanUrl = streamUrl.trim();
    if (m3u8ByUrl.has(cleanUrl)) return;

    const metaTitle = activeMatch?.title || 'Chưa rõ giờ - Trận bóng đá - Chưa rõ BLV';
    const metaIsLive = activeMatch ? Boolean(activeMatch.isLive) : true;
    const metaTab = activeMatch?.tabName || 'Đang Diễn Ra';
    const metaMatchId = activeMatch?.id || '';
    const metaMatchUrl = activeMatch?.url || pageUrl || TARGET_URL;

    m3u8ByUrl.set(cleanUrl, {
      matchId: metaMatchId,
      title: metaTitle,
      isLive: metaIsLive,
      tabName: metaTab,
      matchPageUrl: metaMatchUrl,
      url: cleanUrl,
      headers: {
        'user-agent': headers['user-agent'] || deviceConfig.userAgent,
        referer: headers['referer'] || pageUrl || metaMatchUrl || TARGET_URL,
        origin: headers['origin'] || new URL(TARGET_URL).origin,
      },
    });

    log('M3U8', `[${metaTitle}] Bắt được luồng .m3u8 thật: ${cleanUrl}`);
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

      recordRealM3u8(url, headers, page.url());
    });

    page.on('response', async (res) => {
      const url = res.url();
      if (apiMap.has(url)) {
        apiMap.get(url).status = res.status();
      }

      const reqHeaders = res.request().headers();
      recordRealM3u8(url, reqHeaders, page.url());

      if (url.includes('live.json') && res.ok()) {
        try {
          const jsonData = await res.json();
          if (extractMatchListFromPayload(jsonData).length > 0) {
            liveJsonPayload = jsonData;
          }
        } catch (err) {
          log('WARN', `Không parse được JSON từ response live.json: ${err.message}`);
        }
      }

      // Kiểm tra body response JSON/text xem có chứa link .m3u8 ẩn không
      const ct = (res.headers()['content-type'] || '').toLowerCase();
      if (
        res.ok() &&
        (ct.includes('json') || ct.includes('text') || ct.includes('mpegurl')) &&
        !url.includes('.ts')
      ) {
        try {
          const bodyText = await res.text();
          if (bodyText && bodyText.length <= 500000 && bodyText.includes('.m3u8')) {
            for (const foundUrl of extractM3u8FromText(bodyText)) {
              recordRealM3u8(foundUrl, reqHeaders, page.url());
            }
          }
        } catch {
          // Bỏ qua nếu response không đọc được text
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
        await targetPage.waitForTimeout(500);
      }
    }

    for (const fr of targetPage.frames()) {
      const fUrl = fr.url();
      if (fUrl && fUrl !== 'about:blank') {
        if (!iframeSet.has(fUrl)) iframeSet.add(fUrl);
        if (isM3u8Url(fUrl)) recordRealM3u8(fUrl, {}, targetPage.url());
      }
    }
  }

  try {
    log('INFO', 'Đang mở trang chính để lấy dữ liệu và link trận từ DOM...');
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS }).catch((err) => {
      log('WARN', `Trang chính tải chậm/lỗi: ${err.message}`);
    });
    await page.waitForTimeout(2500);

    // Quét link thật từ DOM trên trang chủ và các tab
    const domLinksById = new Map();
    for (const item of await collectDomMatchLinks(page, TARGET_URL)) {
      if (item.id && !domLinksById.has(item.id)) {
        domLinksById.set(item.id, item);
      }
    }

    for (const tabLabel of ['Đang Diễn Ra', 'Sắp Diễn Ra']) {
      if (isDeadlineReached()) break;
      const tabLoc = page
        .locator('button, a, div, span')
        .filter({ hasText: new RegExp(tabLabel, 'i') })
        .first();
      if ((await tabLoc.count().catch(() => 0)) > 0) {
        await tabLoc.click({ timeout: 2000, force: true }).catch(() => {});
        await page.waitForTimeout(900);
        await page.evaluate(() => window.scrollBy(0, 800)).catch(() => {});
        await page.waitForTimeout(600);
        for (const item of await collectDomMatchLinks(page, TARGET_URL)) {
          if (item.id && !domLinksById.has(item.id)) {
            domLinksById.set(item.id, item);
          }
        }
      }
    }

    if (!liveJsonPayload || extractMatchListFromPayload(liveJsonPayload).length === 0) {
      liveJsonPayload = await fetchLiveJsonReliably(context, page, LIVE_JSON_URL);
    }

    let matchesToVisit = buildFootballMatchList(liveJsonPayload, TARGET_URL, domLinksById).filter(
      (m) => Boolean(m.url)
    );

    // Nếu không có link từ API thì dùng trực tiếp các link trận thực tế thu thập từ DOM
    if (matchesToVisit.length === 0) {
      const domItems = await collectDomMatchLinks(page, TARGET_URL);
      matchesToVisit = domItems
        .filter((d) => /truc-tiep|match|live|bong-da/i.test(d.href) || /vs/i.test(d.text))
        .map((d, idx) => ({
          id: d.id || `dom-${idx + 1}`,
          title: `Chưa rõ giờ - ${cleanLabel(d.text || 'Trận bóng đá')} - Chưa rõ BLV`,
          url: d.href,
          isLive: true,
          tabName: 'Đang Diễn Ra',
        }));
    }

    matchesToVisit = matchesToVisit.slice(0, MAX_MATCHES_TO_VISIT);
    log('INFO', `Tổng số trang trận có link thật sẽ mở để bắt .m3u8: ${matchesToVisit.length}`);

    for (const match of matchesToVisit) {
      if (isDeadlineReached()) {
        log('WARN', 'Đã chạm giới hạn thời gian chạy an toàn, dừng mở thêm trận.');
        break;
      }

      activeMatch = match;
      const beforeCount = m3u8ByUrl.size;

      log('MATCH', `[${match.tabName}] Đang mở: "${match.title}" -> ${match.url}`);
      try {
        await page.goto(match.url, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS });
        await page.waitForTimeout(SETTLE_WAIT_MS);
        await fastInteractPlayer(page);
      } catch (err) {
        log('WARN', `Lỗi/timeout khi mở trận "${match.title}": ${err.message}`);
      }

      const foundNew = m3u8ByUrl.size - beforeCount;
      scannedMatchesLog.push({
        id: match.id,
        title: match.title,
        tabName: match.tabName,
        isLive: match.isLive,
        url: match.url,
        capturedM3u8Count: foundNew,
      });
    }

    activeMatch = null;
  } catch (err) {
    log('ERROR', `Lỗi trong quá trình chạy bot: ${err.message}`);
  } finally {
    await browser.close().catch(() => {});
    log('INFO', 'Đã đóng trình duyệt.');
  }

  const m3u8Entries = Array.from(m3u8ByUrl.values());
  const apiEndpoints = Array.from(apiMap.values());
  const iframes = Array.from(iframeSet);

  log('SUMMARY', `Hoàn tất: bắt được ${m3u8Entries.length} luồng .m3u8 thật.`);
  for (const st of m3u8Entries) {
    log('M3U8_ITEM', `  - ${st.title} -> ${st.url}`);
  }

  const outputDir = path.resolve('output');
  await fs.mkdir(outputDir, { recursive: true });

  const resultPayload = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startTime,
    targetUrl: TARGET_URL,
    liveJsonUrl: LIVE_JSON_URL,
    filterMode: 'real_m3u8_only_with_verified_match_urls',
    m3u8StreamCount: m3u8Entries.length,
    apiCount: apiEndpoints.length,
    iframeCount: iframes.length,
    scannedMatches: scannedMatchesLog,
    apiEndpoints,
    iframes,
    m3u8Streams: m3u8Entries,
  };

  const m3uContent = m3u8Entries.length > 0
    ? buildM3uContent(m3u8Entries, deviceConfig.userAgent)
    : '#EXTM3U\n';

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

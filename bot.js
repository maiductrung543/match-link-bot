import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const TARGET_URL = process.env.TARGET_URL || 'https://giovang.baby';
const LIVE_JSON_URL =
  process.env.LIVE_JSON_URL ||
  'https://live-api.keonhacaitp.one/storage/livestream/live.json';

const KEYWORDS = [
  'live',
  'world cup',
  'k-league',
  'major',
  'hiep',
  'soi keo',
  'iran',
  'philippines',
  'incheon',
  'thanh hoa',
  'binh phuoc',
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

function matchesKeyword(text = '') {
  const normalized = normalizeText(text);
  if (!normalized) return false;
  return KEYWORDS.some((kw) => normalized.includes(normalizeText(kw)));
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

function formatDayMonth(rawDate = '') {
  const m = String(rawDate).match(/^(\d{1,2})[-/](\d{1,2})/);
  if (!m) return '';
  return `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function buildMatchUrlsFromLivePayload(payload, baseUrl) {
  const list = Array.isArray(payload?.response) ? payload.response : [];
  const origin = new URL(baseUrl).origin;
  const urls = [];

  for (const item of list) {
    const isLive = item?.is_live === true || item?.status_code === 'LIVE';
    if (!isLive) continue;

    const homeSlug = item?.teams?.home?.slug || slugify(item?.teams?.home?.name || '');
    const awaySlug = item?.teams?.away?.slug || slugify(item?.teams?.away?.name || '');
    const dm = formatDayMonth(item?.date || item?.day_month || '');
    const id = String(item?.id || '').trim();
    const leagueTitle = item?.league?.title || '';
    const homeName = item?.teams?.home?.name || '';
    const awayName = item?.teams?.away?.name || '';
    const combinedLabel = `${leagueTitle} - ${homeName} vs ${awayName} (LIVE)`.trim();

    if (homeSlug && awaySlug && dm && id) {
      urls.push({
        url: `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${dm}-${id}`,
        title: combinedLabel,
        id,
      });
    }
  }

  return urls;
}

function buildM3uContent(streams, fallbackUserAgent) {
  const lines = ['#EXTM3U'];
  for (const item of streams) {
    const title = (item.title || 'LIVE Match').replace(/,/g, ' ');
    const ua = item.headers?.['user-agent'] || fallbackUserAgent;
    const referer = item.headers?.referer;
    const origin = item.headers?.origin;

    lines.push(`#EXTINF:-1 group-title="LIVE",${title}`);
    if (ua) lines.push(`#EXTVLCOPT:http-user-agent=${ua}`);
    if (referer) lines.push(`#EXTVLCOPT:http-referrer=${referer}`);
    if (origin) lines.push(`#EXTHTTP:{"origin":"${origin}"}`);
    lines.push(item.url);
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  log('INFO', `Bắt đầu chạy bot. Target URL: ${TARGET_URL}`);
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
  let currentContextTitle = 'LIVE';
  let liveJsonPayload = null;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ...deviceConfig,
    ignoreHTTPSErrors: true,
  });

  const recordStream = (url, headers = {}, pageUrl = '') => {
    if (!isM3u8Url(url) || streamMap.has(url)) return;
    streamMap.set(url, {
      url,
      title: currentContextTitle,
      headers: {
        'user-agent': headers['user-agent'] || deviceConfig.userAgent,
        referer: headers['referer'] || pageUrl || TARGET_URL,
        origin: headers['origin'] || new URL(TARGET_URL).origin,
      },
    });
    log('M3U8', `Bắt được luồng .m3u8 (${currentContextTitle}): ${url}`);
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
          const count = Array.isArray(jsonData?.response) ? jsonData.response.length : 0;
          log('INFO', `Đã đọc live.json thành công (${count} mục trong response).`);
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

  try {
    log('INFO', 'Đang mở trang chính...');
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    log('INFO', `Đã tải trang: ${page.url()} | Tiêu đề: ${await page.title()}`);

    const derivedMatches = buildMatchUrlsFromLivePayload(liveJsonPayload, TARGET_URL);
    log('INFO', `Tạo được ${derivedMatches.length} URL trận LIVE từ live.json.`);

    const filteredMatches = derivedMatches.filter((m) => matchesKeyword(m.title));
    const matchesToVisit = (filteredMatches.length > 0 ? filteredMatches : derivedMatches).slice(
      0,
      10
    );

    log('INFO', `Số trận LIVE sẽ truy cập trực tiếp: ${matchesToVisit.length}`);

    for (const match of matchesToVisit) {
      currentContextTitle = match.title;
      log('MATCH', `Đang mở trang trận: "${match.title}" -> ${match.url}`);
      try {
        await page.goto(match.url, { waitUntil: 'domcontentloaded', timeout: 35000 });
        await page.waitForTimeout(4000);
        await interactWithPlayer(page, match.id);
      } catch (err) {
        log('WARN', `Lỗi khi mở trận "${match.title}": ${err.message}`);
      }
    }

    log('INFO', 'Quay lại trang chính để quét thêm phần tử khớp từ khóa...');
    currentContextTitle = 'LIVE';
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3500);

    const candidates = await page.evaluate(
      ({ selector, keywords }) => {
        const norm = (s) =>
          (s || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/\p{Diacritic}/gu, '')
            .replace(/đ/g, 'd')
            .replace(/\s+/g, ' ')
            .trim();

        const kws = keywords.map(norm);
        const els = Array.from(document.querySelectorAll(selector));
        const seenTexts = new Set();
        const result = [];

        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;

          const rawText = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          const nText = norm(rawText);
          if (!nText || nText.length > 180) continue;
          if (!kws.some((k) => nText.includes(k))) continue;
          if (seenTexts.has(nText)) continue;

          seenTexts.add(nText);
          result.push({ index: i, text: rawText });
        }
        return result.slice(0, 15);
      },
      { selector: CLICKABLE_SELECTOR, keywords: KEYWORDS }
    );

    log('INFO', `Tìm thấy ${candidates.length} phần tử khớp từ khóa trận đấu.`);

    for (const item of candidates) {
      currentContextTitle = item.text.slice(0, 80);
      log('CLICK', `Đang bấm vào mục: "${currentContextTitle}"`);
      try {
        const targetEl = page.locator(CLICKABLE_SELECTOR).nth(item.index);
        await targetEl.scrollIntoViewIfNeeded({ timeout: 3000 });
        await targetEl.click({ timeout: 4000, force: true });
        await page.waitForTimeout(2500);
        await interactWithPlayer(page, 'CLICK');
      } catch (err) {
        log('WARN', `Không click được mục "${currentContextTitle}": ${err.message}`);
      }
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

  log('SUMMARY', `Tổng số luồng .m3u8 bắt được: ${m3u8Streams.length}`);
  for (const st of m3u8Streams) {
    log('M3U8_LIST', `  - ${st.title} -> ${st.url}`);
  }

  const outputDir = path.resolve('output');
  await fs.mkdir(outputDir, { recursive: true });

  const resultPayload = {
    generatedAt: new Date().toISOString(),
    targetUrl: TARGET_URL,
    liveJsonUrl: LIVE_JSON_URL,
    keywords: KEYWORDS,
    apiCount: apiEndpoints.length,
    iframeCount: iframes.length,
    streamCount: m3u8Streams.length,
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

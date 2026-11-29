// bot.js
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const TARGET_URL = process.env.TARGET_URL || 'https://giovang.baby';
const OUTPUT_DIR = process.env.OUTPUT_DIR || './output';
const MAX_CLICKS = Number(process.env.MAX_CLICKS || '6');

async function runBot() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  const page = await context.newPage();

  const apiEndpoints = new Map();
  const m3u8Streams = new Map();
  let currentLabel = 'Trang chủ';

  const recordM3u8 = (url, headers = {}, pageUrl = TARGET_URL, matchTitle = '') => {
    if (!url || !url.includes('.m3u8')) return;
    if (!m3u8Streams.has(url)) {
      m3u8Streams.set(url, {
        url,
        pageUrl,
        matchTitle: matchTitle || currentLabel || 'GIOVANG Stream',
        referer: headers['referer'] || pageUrl || TARGET_URL,
        origin: headers['origin'] || '',
        userAgent: headers['user-agent'] || '',
        capturedAt: new Date().toISOString(),
      });
    }
  };

  const attachListeners = (targetPage) => {
    targetPage.on('request', (req) => {
      const url = req.url();
      const resourceType = req.resourceType();
      const headers = req.headers();

      recordM3u8(url, headers, targetPage.url(), currentLabel);

      if (resourceType === 'xhr' || resourceType === 'fetch') {
        if (!apiEndpoints.has(url)) {
          apiEndpoints.set(url, {
            url,
            method: req.method(),
            status: null,
            sampleKeys: [],
          });
        }
      }
    });

    targetPage.on('response', async (res) => {
      const url = res.url();
      const reqType = res.request().resourceType();

      recordM3u8(url, res.request().headers(), targetPage.url(), currentLabel);

      if (reqType === 'xhr' || reqType === 'fetch') {
        const contentType = res.headers()['content-type'] || '';
        const entry = apiEndpoints.get(url) || {
          url,
          method: res.request().method(),
          status: res.status(),
          sampleKeys: [],
        };
        entry.status = res.status();

        if (contentType.includes('application/json')) {
          try {
            const json = await res.json();
            if (Array.isArray(json) && json[0] && typeof json[0] === 'object') {
              entry.sampleKeys = Object.keys(json[0]);
            } else if (json && typeof json === 'object') {
              entry.sampleKeys = Object.keys(json);
            }
          } catch {
            // Bỏ qua nếu không phải JSON hợp lệ
          }
        }
        apiEndpoints.set(url, entry);
      }
    });
  };

  context.on('page', (newPage) => {
    attachListeners(newPage);
  });

  attachListeners(page);

  console.log(`Đang mở trang: ${TARGET_URL}`);
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(6000);

  // Tìm các thẻ/nút có thể bấm chứa từ khóa trận đấu hoặc LIVE
  const clickableTargets = await page.evaluate((limit) => {
    const keywords = [
      'live',
      'world cup',
      'k-league',
      'major',
      'hiệp',
      'soi kèo',
      'iran',
      'philippines',
      'incheon',
    ];
    const candidates = Array.from(
      document.querySelectorAll('a, button, [role="button"], div[class*="match"], div[class*="card"], div[class*="item"]')
    );

    const results = [];
    const seenTexts = new Set();

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 36) continue;
      if (rect.width > window.innerWidth * 1.1) continue;

      const text = (el.innerText || el.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text || text.length < 4 || text.length > 220) continue;

      const lower = text.toLowerCase();
      const matched = keywords.some((k) => lower.includes(k));
      if (!matched) continue;

      const key = text.slice(0, 80);
      if (seenTexts.has(key)) continue;
      seenTexts.add(key);

      results.push({
        text: text.slice(0, 120),
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
      });

      if (results.length >= limit) break;
    }
    return results;
  }, MAX_CLICKS);

  for (const target of clickableTargets) {
    try {
      currentLabel = target.text;
      console.log(`Đang bấm vào mục: ${target.text}`);

      await page.mouse.click(target.x, target.y);
      await page.waitForTimeout(4500);

      // Thử bấm vào vùng player/video nếu xuất hiện
      const playSelectors = ['video', 'iframe', '.jwplayer', '.vjs-tech', 'button[class*="play"]'];
      for (const sel of playSelectors) {
        const el = await page.$(sel);
        if (el) {
          await el.click({ timeout: 1500 }).catch(() => {});
          break;
        }
      }
      await page.waitForTimeout(3000);

      // Nếu bị điều hướng sang trang khác thì quay lại trang danh sách để bấm mục tiếp theo
      if (page.url() !== TARGET_URL && !page.url().startsWith(TARGET_URL)) {
        await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(3000);
      }
    } catch {
      // Bỏ qua nếu tương tác gặp lỗi
    }
  }

  const result = {
    source: TARGET_URL,
    scrapedAt: new Date().toISOString(),
    discoveredTargets: clickableTargets,
    apiEndpoints: Array.from(apiEndpoints.values()),
    m3u8Streams: Array.from(m3u8Streams.values()),
  };

  await fs.writeFile(
    path.join(OUTPUT_DIR, 'result.json'),
    JSON.stringify(result, null, 2),
    'utf8'
  );

  // Luôn tạo file matches.m3u hợp lệ (kể cả khi chưa bắt được link nào)
  const m3uLines = ['#EXTM3U'];
  let idx = 1;
  for (const stream of result.m3u8Streams) {
    const title = stream.matchTitle || `Match Stream ${idx}`;
    m3uLines.push(`#EXTINF:-1 group-title="GIOVANG",${title}`);
    if (stream.referer) {
      m3uLines.push(`#EXTVLCOPT:http-referrer=${stream.referer}`);
    }
    if (stream.origin) {
      m3uLines.push(`#EXTVLCOPT:http-origin=${stream.origin}`);
    }
    if (stream.userAgent) {
      m3uLines.push(`#EXTVLCOPT:http-user-agent=${stream.userAgent}`);
    }
    m3uLines.push(stream.url);
    idx += 1;
  }

  const m3uContent = `${m3uLines.join('\n')}\n`;
  await fs.writeFile(path.join(OUTPUT_DIR, 'matches.m3u'), m3uContent, 'utf8');
  await fs.writeFile('matches.m3u', m3uContent, 'utf8');

  await browser.close();
  console.log(
    `Hoàn tất. Bắt được ${result.apiEndpoints.length} API request và ${result.m3u8Streams.length} link .m3u8.`
  );
}

runBot().catch((err) => {
  console.error('Lỗi chạy bot:', err);
  process.exit(1);
});

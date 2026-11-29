// bot.js
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const TARGET_URL = process.env.TARGET_URL || 'https://giovang.baby';
const OUTPUT_DIR = process.env.OUTPUT_DIR || './output';
const MAX_SUBPAGES = Number(process.env.MAX_SUBPAGES || '5');

async function runBot() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport: { width: 1366, height: 768 },
  });

  const page = await context.newPage();

  const apiEndpoints = new Map();
  const m3u8Streams = new Map();

  page.on('request', (req) => {
    const url = req.url();
    const resourceType = req.resourceType();

    if (url.includes('.m3u8')) {
      const headers = req.headers();
      m3u8Streams.set(url, {
        url,
        method: req.method(),
        referer: headers['referer'] || TARGET_URL,
        origin: headers['origin'] || '',
        userAgent: headers['user-agent'] || '',
        capturedAt: new Date().toISOString(),
      });
    }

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

  page.on('response', async (res) => {
    const url = res.url();
    const reqType = res.request().resourceType();

    if (url.includes('.m3u8') && !m3u8Streams.has(url)) {
      m3u8Streams.set(url, {
        url,
        method: res.request().method(),
        referer: res.request().headers()['referer'] || TARGET_URL,
        origin: res.request().headers()['origin'] || '',
        userAgent: res.request().headers()['user-agent'] || '',
        capturedAt: new Date().toISOString(),
      });
    }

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

  console.log(`Đang mở trang chính: ${TARGET_URL}`);
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(6000);

  const matchLinks = await page.$$eval(
    'a[href]',
    (els, limit) => {
      const seen = new Set();
      const items = [];
      for (const a of els) {
        const href = a.href;
        if (!href || href.startsWith('javascript:') || href.startsWith('#')) continue;
        if (seen.has(href)) continue;
        seen.add(href);
        items.push({
          href,
          text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        });
        if (items.length >= limit) break;
      }
      return items;
    },
    MAX_SUBPAGES
  );

  for (const item of matchLinks) {
    try {
      const subPage = await context.newPage();
      subPage.on('request', (req) => {
        const u = req.url();
        if (u.includes('.m3u8')) {
          const h = req.headers();
          m3u8Streams.set(u, {
            url: u,
            pageUrl: item.href,
            matchTitle: item.text || 'Match Stream',
            referer: h['referer'] || item.href,
            origin: h['origin'] || '',
            userAgent: h['user-agent'] || '',
            capturedAt: new Date().toISOString(),
          });
        }
      });

      await subPage.goto(item.href, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await subPage.waitForTimeout(4000);

      const playSelectors = ['video', '.jwplayer', '.vjs-tech', 'button[class*="play"]'];
      for (const sel of playSelectors) {
        const el = await subPage.$(sel);
        if (el) {
          await el.click({ timeout: 1500 }).catch(() => {});
          break;
        }
      }
      await subPage.waitForTimeout(3000);
      await subPage.close();
    } catch {
      // Bỏ qua trang con gặp lỗi timeout/mạng
    }
  }

  const result = {
    source: TARGET_URL,
    scrapedAt: new Date().toISOString(),
    discoveredMatchLinks: matchLinks,
    apiEndpoints: Array.from(apiEndpoints.values()),
    m3u8Streams: Array.from(m3u8Streams.values()),
  };

  await fs.writeFile(
    path.join(OUTPUT_DIR, 'result.json'),
    JSON.stringify(result, null, 2),
    'utf8'
  );

  const m3uLines = ['#EXTM3U'];
  let idx = 1;
  for (const stream of result.m3u8Streams) {
    const title = stream.matchTitle || `Match Stream ${idx}`;
    m3uLines.push(`#EXTINF:-1,${title}`);
    if (stream.referer) {
      m3uLines.push(`#EXTVLCOPT:http-referrer=${stream.referer}`);
    }
    if (stream.userAgent) {
      m3uLines.push(`#EXTVLCOPT:http-user-agent=${stream.userAgent}`);
    }
    m3uLines.push(stream.url);
    idx += 1;
  }

  await fs.writeFile(
    path.join(OUTPUT_DIR, 'matches.m3u'),
    m3uLines.join('\n'),
    'utf8'
  );

  await browser.close();
  console.log(
    `Hoàn tất. Tìm thấy ${result.apiEndpoints.length} API request và ${result.m3u8Streams.length} link .m3u8.`
  );
}

runBot().catch((err) => {
  console.error('Lỗi chạy bot:', err);
  process.exit(1);
});

import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const TARGET_URL = process.env.TARGET_URL || 'https://giovang.baby';
const LIVE_JSON_URL =
  process.env.LIVE_JSON_URL ||
  'https://live-api.keonhacaitp.one/storage/livestream/live.json';

const MAX_MATCHES_TO_VISIT = Number(process.env.MAX_MATCHES || 35);
const MAX_TOTAL_RUNTIME_MS = Number(process.env.MAX_RUNTIME_MS || 180000);
const GOTO_TIMEOUT_MS = Number(process.env.GOTO_TIMEOUT_MS || 18000);
const SETTLE_WAIT_MS = Number(process.env.SETTLE_WAIT_MS || 2400);

const GROUP_NAME = process.env.M3U_GROUP_NAME || 'Giờ Vàng TV';

const PLAYER_SELECTORS = [
  'video',
  'iframe',
  '.jwplayer',
  '.vjs-tech',
  'button[class*="play"]',
  '[class*="play"]',
];

const NON_CASTER_WORDS = new Set([
  'live',
  'hot',
  'hd',
  'full hd',
  'fhd',
  'sd',
  'vs',
  'ft',
  'ht',
  'h1',
  'h2',
  'soi kèo',
  'cược ngay',
  'đang diễn ra',
  'sắp diễn ra',
  'bóng đá',
  'trực tiếp',
  'chưa rõ blv',
  'chưa rõ giờ',
  'trận bóng đá',
]);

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

function isValidCasterCandidate(name = '') {
  const cleaned = cleanLabel(name);
  if (!cleaned || cleaned.length < 2 || cleaned.length > 28) return false;
  const norm = normalizeText(cleaned);
  if (NON_CASTER_WORDS.has(norm)) return false;
  if (/^\d+([:/-]\d+)*$/.test(cleaned)) return false;
  if (/^[a-f0-9]{8,}$/i.test(cleaned)) return false;
  if (/\bvs\b/i.test(cleaned)) return false;
  return true;
}

function stripTrailingCodeAndDateFromTeam(rawName = '') {
  let s = cleanLabel(rawName);
  if (!s) return '';

  s = s.replace(/\b[a-f0-9]{8,}\b/gi, ' ');
  s = s.replace(/\b[A-Za-z0-9]{10,}\b/g, ' ');

  s = s.replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ');
  s = s.replace(/\b\d{1,2}\s+\d{1,2}\b/g, ' ');
  s = s.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');

  s = s
    .replace(/\?/g, ' ')
    .replace(/\b(soi kèo|cược ngay|live|hot|đang diễn ra|sắp diễn ra|trực tiếp)\b/gi, ' ')
    .replace(/[-–—|]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}

function cleanMatchName(rawMatch = '') {
  let m = cleanLabel(rawMatch);
  if (!m) return '';

  const vsSplit = m.split(/\s+vs\s+/i);
  if (vsSplit.length >= 2) {
    const t1 = stripTrailingCodeAndDateFromTeam(vsSplit[0]);
    const t2 = stripTrailingCodeAndDateFromTeam(vsSplit.slice(1).join(' vs '));
    if (t1 && t2) {
      return normalizeText(t1) === normalizeText(t2) ? t1 : `${t1} vs ${t2}`;
    }
    if (t1 || t2) return t1 || t2;
  }

  return stripTrailingCodeAndDateFromTeam(m);
}

function formatHourDate(rawDate = '', rawTime = '') {
  let datePart = '';
  const dMatch = String(rawDate || '').match(/(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?/);
  if (dMatch) {
    datePart = `${dMatch[1].padStart(2, '0')}/${dMatch[2].padStart(2, '0')}`;
  }

  let timePart = '';
  const tMatch = String(rawTime || '').match(/(\d{1,2}:\d{2})/);
  if (tMatch) {
    timePart = tMatch[1].padStart(5, '0');
  }

  if (timePart && datePart) return `${timePart} ${datePart}`;
  if (timePart) return timePart;
  if (datePart) return datePart;
  return '';
}

function extractTimeDateFromTimestamp(tsVal) {
  if (!tsVal) return '';
  let num = Number(tsVal);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num < 1e12) num *= 1000;
  const d = new Date(num);
  if (Number.isNaN(d.getTime())) return '';

  const vnTime = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const hh = String(vnTime.getUTCHours()).padStart(2, '0');
  const mm = String(vnTime.getUTCMinutes()).padStart(2, '0');
  const dd = String(vnTime.getUTCDate()).padStart(2, '0');
  const mo = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} ${dd}/${mo}`;
}

function extractCasterName(item) {
  const candidates = [
    item?.caster?.name,
    item?.caster?.nickname,
    item?.caster?.title,
    item?.blv?.name,
    item?.blv?.nickname,
    item?.blv?.title,
    item?.commentator?.name,
    item?.commentator?.title,
    Array.isArray(item?.blv) ? item.blv[0] : item?.blv,
    item?.caster_name,
    item?.commentator,
    item?.streamer?.name,
    item?.streamer,
  ];
  for (const c of candidates) {
    const val = typeof c === 'string' ? c : c?.name || c?.nickname || c?.title || '';
    if (isValidCasterCandidate(val)) {
      return cleanLabel(val);
    }
  }
  return '';
}

function extractMatchListFromPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.response)) return payload.response;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.matches)) return payload.matches;
  if (Array.isArray(payload?.list)) return payload.list;
  if (Array.isArray(payload?.upcoming)) return payload.upcoming;
  if (payload?.data && Array.isArray(payload.data.response)) return payload.data.response;
  if (payload?.data && Array.isArray(payload.data.matches)) return payload.data.matches;
  if (payload?.data && Array.isArray(payload.data.upcoming)) return payload.data.upcoming;
  return [];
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

// Cấu trúc chuẩn: [giờ ngày] Tên Trận Đấu [ Tên BLV ]
function composeStandardTitle({ hourDate = '', matchName = '', caster = '' }) {
  const dt = cleanLabel(hourDate) || 'Chưa rõ giờ';
  const mn = cleanMatchName(matchName) || 'Trận bóng đá';
  const blv = isValidCasterCandidate(caster) ? cleanLabel(caster) : 'Chưa rõ BLV';
  return `[${dt}] ${mn} [ ${blv} ]`;
}

function parseTitleParts(formattedTitle = '') {
  const m = String(formattedTitle || '').match(/^\[([^\]]+)\]\s*(.+?)\s*\[\s*([^\]]+)\s*\]$/);
  if (!m) {
    return { hourDate: '', matchName: '', caster: '' };
  }
  return {
    hourDate: m[1] === 'Chưa rõ giờ' ? '' : m[1].trim(),
    matchName: m[2] === 'Trận bóng đá' ? '' : cleanMatchName(m[2]),
    caster: m[3] === 'Chưa rõ BLV' ? '' : m[3].trim(),
  };
}

function buildOrderedMatchTitleFromApi(item) {
  let hourDate = formatHourDate(
    item?.date || item?.day_month || item?.match_date || item?.start_date || '',
    item?.time || item?.match_time || item?.start_time || ''
  );

  if (!hourDate) {
    hourDate = extractTimeDateFromTimestamp(
      item?.timestamp ||
        item?.start_timestamp ||
        item?.kickoff ||
        item?.start_at ||
        item?.time_start
    );
  }

  if (!hourDate) {
    const rawStr = `${item?.slug || ''} ${item?.url || ''} ${item?.date || ''}`;
    const dSlug = rawStr.match(/(\d{1,2})[-/](\d{1,2})/);
    if (dSlug) {
      hourDate = `${dSlug[1].padStart(2, '0')}/${dSlug[2].padStart(2, '0')}`;
    }
  }

  const home = stripTrailingCodeAndDateFromTeam(
    item?.teams?.home?.name || item?.home_name || item?.homeTeam || item?.home?.name || ''
  );
  const away = stripTrailingCodeAndDateFromTeam(
    item?.teams?.away?.name || item?.away_name || item?.awayTeam || item?.away?.name || ''
  );
  const caster = extractCasterName(item);

  let matchName = '';
  if (home && away) {
    matchName = normalizeText(home) === normalizeText(away) ? home : `${home} vs ${away}`;
  } else {
    matchName =
      home ||
      away ||
      cleanLabel(item?.title || item?.match_title || item?.name || item?.league?.title || '');
  }

  return composeStandardTitle({ hourDate, matchName, caster });
}

function parseInfoFromTextBlock(rawText = '', fallbackUrl = '', domCaster = '', defaultTabName = '') {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();

  const timeMatch = text.match(/\b(\d{1,2}:\d{2})(?::\d{2})?\b/);
  const dateMatch = text.match(/\b(\d{1,2}[/-]\d{1,2})\b/);
  let hourDate = '';
  if (timeMatch && dateMatch) {
    const dNorm = dateMatch[1].replace('-', '/');
    const [dd, mo] = dNorm.split('/');
    hourDate = `${timeMatch[1].padStart(5, '0')} ${dd.padStart(2, '0')}/${mo.padStart(2, '0')}`;
  } else if (timeMatch) {
    hourDate = timeMatch[1].padStart(5, '0');
  } else if (dateMatch) {
    const dNorm = dateMatch[1].replace('-', '/');
    const [dd, mo] = dNorm.split('/');
    hourDate = `${dd.padStart(2, '0')}/${mo.padStart(2, '0')}`;
  }

  if (!hourDate && fallbackUrl) {
    const urlDate = fallbackUrl.match(/[-/](\d{2})-(\d{2})(?:[-/]|$)/);
    if (urlDate) {
      hourDate = `${urlDate[1]}/${urlDate[2]}`;
    }
  }

  let caster = isValidCasterCandidate(domCaster) ? cleanLabel(domCaster) : '';
  if (!caster && text) {
    const blvMatch = text.match(
      /(?:BLV|Caster|Bình luận viên)\s*[:\-]?\s*([A-Za-zÀ-ỹ0-9_.\s+]{2,25})/i
    );
    if (blvMatch && isValidCasterCandidate(blvMatch[1])) {
      caster = cleanLabel(blvMatch[1]);
    }
  }

  let matchName = '';
  if (text) {
    const vsMatch = text.match(
      /([A-Za-zÀ-ỹ0-9.\s'-]{2,35}?)\s+vs\s+([A-Za-zÀ-ỹ0-9.\s'-]{2,35}?)(?=\s+(?:BLV|Caster|LIVE|Sắp Diễn Ra|\d{1,2}:\d{2}|\d{1,2}\/\d{1,2}|$))/i
    );
    if (vsMatch) {
      const t1 = stripTrailingCodeAndDateFromTeam(vsMatch[1]);
      const t2 = stripTrailingCodeAndDateFromTeam(vsMatch[2]);
      if (t1 && t2) {
        matchName = normalizeText(t1) === normalizeText(t2) ? t1 : `${t1} vs ${t2}`;
      }
    }
  }

  if (!matchName && fallbackUrl) {
    const slugMatch = fallbackUrl.match(
      /truc-tiep-([a-z0-9-]+)-vs-([a-z0-9-]+?)(?:-\d{2}-\d{2}(?:-[a-f0-9]+|-\d+)|-[a-f0-9]{6,}|-\d+)?$/i
    );
    if (slugMatch) {
      const s1 = stripTrailingCodeAndDateFromTeam(
        slugMatch[1].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      );
      const s2 = stripTrailingCodeAndDateFromTeam(
        slugMatch[2].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      );
      if (s1 && s2) {
        matchName = normalizeText(s1) === normalizeText(s2) ? s1 : `${s1} vs ${s2}`;
      }
    }
  }

  return {
    hourDate,
    matchName,
    caster,
    isUpcoming: normalizeText(defaultTabName).includes('sap dien ra'),
  };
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
    lower.includes('upcoming') ||
    lower.includes('schedule') ||
    lower.includes('stream') ||
    lower.includes('fixture') ||
    lower.includes('event')
  );
}

function resolveMatchUrlFromApiItem(item, baseUrl, domLinksById) {
  const origin = new URL(baseUrl).origin;
  const id = String(item?.id || item?.match_id || '').trim();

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

  if (id && domLinksById.has(id)) {
    return domLinksById.get(id).href;
  }

  const homeNorm = normalizeText(item?.teams?.home?.name || item?.home_name || '');
  const awayNorm = normalizeText(item?.teams?.away?.name || item?.away_name || '');
  for (const [, candidate] of domLinksById.entries()) {
    const cNorm = normalizeText(candidate.href);
    if (
      homeNorm &&
      awayNorm &&
      cNorm.includes(homeNorm.split(' ')[0]) &&
      cNorm.includes(awayNorm.split(' ')[0])
    ) {
      return candidate.href;
    }
  }

  return '';
}

function buildAllMatchList(payloads, baseUrl, domLinksById = new Map()) {
  const payloadList = Array.isArray(payloads) ? payloads : [payloads];
  const combinedItems = [];
  for (const pl of payloadList) {
    for (const row of extractMatchListFromPayload(pl)) {
      combinedItems.push(row);
    }
  }

  const matches = [];
  const seenKeys = new Set();

  for (let idx = 0; idx < combinedItems.length; idx++) {
    const item = combinedItems[idx];
    const id = String(item?.id || item?.match_id || `api-${idx + 1}`).trim();
    const domItem = id && domLinksById.has(id) ? domLinksById.get(id) : null;

    const apiTitle = buildOrderedMatchTitleFromApi(item);
    const apiParts = parseTitleParts(apiTitle);
    const domParsed = domItem
      ? parseInfoFromTextBlock(domItem.text, domItem.href, domItem.caster, domItem.tabName)
      : null;

    const title = composeStandardTitle({
      hourDate: apiParts.hourDate || domParsed?.hourDate || '',
      matchName: apiParts.matchName || domParsed?.matchName || '',
      caster: apiParts.caster || domParsed?.caster || '',
    });

    const isLive = isLiveMatchItem(item);
    const tabName = domItem?.tabName || (isLive ? 'Đang Diễn Ra' : 'Sắp Diễn Ra');
    const matchUrl = resolveMatchUrlFromApiItem(item, baseUrl, domLinksById);

    const dedupKey = `${id}|${matchUrl}|${idx}`;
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
    const title = cleanLabel(item.title || '[Chưa rõ giờ] Trận bóng đá [ Chưa rõ BLV ]');
    const ua = item.headers?.['user-agent'] || fallbackUserAgent;
    const referer = item.headers?.referer;
    const origin = item.headers?.origin;

    lines.push(`#EXTINF:-1 group-title="${GROUP_NAME}",${title}`);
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

async function collectDomMatchLinks(targetPage, baseUrl, currentTabName = '') {
  const origin = new URL(baseUrl).origin;
  return await targetPage.evaluate(
    ({ originStr, tabLabel }) => {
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

        const cardEl =
          a.closest('[class*="match"], [class*="card"], [class*="item"], li, tr, article') || a;
        const cardText = (cardEl.innerText || cardEl.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        const linkText = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
        const text = cardText.length >= linkText.length ? cardText : linkText;

        let caster = '';
        const subNodes = Array.from(
          cardEl.querySelectorAll(
            '[class*="blv"], [class*="caster"], [class*="commentator"], span, small, em, b, strong, button'
          )
        );
        for (const el of subNodes) {
          const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!t || t.length < 2 || t.length > 24) continue;
          const m = t.match(/^(?:BLV|Caster)\s*[:\-]?\s*(.+)$/i);
          if (m && m[1]) {
            caster = m[1].trim();
            break;
          }
          if (/^[A-ZÀ-Ỹ][a-zà-ỹA-ZÀ-ỹ0-9_.\s]{1,18}$/.test(t) && !/\bvs\b/i.test(t)) {
            const low = t.toLowerCase();
            if (
              ![
                'live',
                'hot',
                'hd',
                'full hd',
                'soi kèo',
                'cược ngay',
                'đang diễn ra',
                'sắp diễn ra',
              ].includes(low)
            ) {
              caster = t;
            }
          }
        }

        const idMatch = fullUrl.match(/[-/](\d+)(?:[/?#]|$)/);
        const id = idMatch ? idMatch[1] : '';

        const inferredTab =
          tabLabel ||
          (/sắp diễn ra|upcoming/i.test(cardText) ? 'Sắp Diễn Ra' : 'Đang Diễn Ra');

        if (!seen.has(fullUrl)) {
          seen.add(fullUrl);
          items.push({ id, href: fullUrl, text, caster, tabName: inferredTab });
        }
      }
      return items;
    },
    { originStr: origin, tabLabel: currentTabName }
  );
}

async function scrollAndCollectTabMatches(targetPage, baseUrl, tabLabel) {
  const collected = [];
  const tabLoc = targetPage
    .locator('button, a, div, span')
    .filter({ hasText: new RegExp(tabLabel, 'i') })
    .first();

  if ((await tabLoc.count().catch(() => 0)) > 0) {
    await tabLoc.click({ timeout: 2500, force: true }).catch(() => {});
    await targetPage.waitForTimeout(1200);
  }

  for (let step = 0; step < 3; step++) {
    if (step > 0) {
      await targetPage.evaluate(() => window.scrollBy(0, 1100)).catch(() => {});
      await targetPage.waitForTimeout(700);
    }
    const batch = await collectDomMatchLinks(targetPage, baseUrl, tabLabel);
    for (const item of batch) {
      collected.push(item);
    }
  }

  return collected;
}

async function extractMatchInfoFromOpenPage(targetPage, fallbackMatch) {
  const pageSnapshot = await targetPage
    .evaluate(() => {
      const title = document.title || '';
      const h1 = (document.querySelector('h1')?.innerText || '').replace(/\s+/g, ' ').trim();
      const timeEls = Array.from(
        document.querySelectorAll('time, [class*="time"], [class*="date"], [class*="schedule"]')
      )
        .map((e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .slice(0, 8)
        .join(' | ');
      const bodySample = (document.body?.innerText || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1600);

      let domCaster = '';
      const casterEls = Array.from(
        document.querySelectorAll(
          '[class*="blv"], [class*="caster"], [class*="commentator"], [data-blv], [data-caster]'
        )
      );
      for (const el of casterEls) {
        const txt = (
          el.innerText ||
          el.textContent ||
          el.getAttribute('data-blv') ||
          el.getAttribute('data-caster') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (txt && txt.length >= 2 && txt.length <= 28) {
          const m = txt.match(/^(?:BLV|Caster)\s*[:\-]?\s*(.+)$/i);
          domCaster = (m ? m[1] : txt).trim();
          if (domCaster) break;
        }
      }

      return { title, h1, timeEls, bodySample, domCaster };
    })
    .catch(() => ({ title: '', h1: '', timeEls: '', bodySample: '', domCaster: '' }));

  const combinedText = `${pageSnapshot.timeEls} | ${pageSnapshot.h1} | ${pageSnapshot.title} | ${pageSnapshot.bodySample}`;
  const parsed = parseInfoFromTextBlock(
    combinedText,
    fallbackMatch?.url || targetPage.url(),
    pageSnapshot.domCaster,
    fallbackMatch?.tabName || ''
  );

  const currentParts = parseTitleParts(fallbackMatch?.title || '');

  return composeStandardTitle({
    hourDate: currentParts.hourDate || parsed.hourDate,
    matchName: currentParts.matchName || parsed.matchName || cleanMatchName(pageSnapshot.h1),
    caster: currentParts.caster || parsed.caster,
  });
}

async function main() {
  const startTime = Date.now();
  const isDeadlineReached = () => Date.now() - startTime >= MAX_TOTAL_RUNTIME_MS;

  log(
    'INFO',
    `Bắt đầu chạy bot (group="${GROUP_NAME}", tìm cả mục Sắp Diễn Ra từ tab/DOM & API liên quan). Target URL: ${TARGET_URL}`
  );

  const deviceConfig = devices['iPhone 14'] || {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  };

  const apiMap = new Map();
  const apiPayloads = [];
  const m3u8ByUrl = new Map();
  const metaByMatchId = new Map();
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

  const findBestMetaForStream = (streamUrl, pageUrl) => {
    if (activeMatch?.title) {
      return activeMatch;
    }
    const idMatch = String(streamUrl || '').match(/(\d{6,})/);
    if (idMatch && metaByMatchId.has(idMatch[1])) {
      return metaByMatchId.get(idMatch[1]);
    }
    const pIdMatch = String(pageUrl || '').match(/[-/](\d+)(?:[/?#]|$)/);
    if (pIdMatch && metaByMatchId.has(pIdMatch[1])) {
      return metaByMatchId.get(pIdMatch[1]);
    }
    const parsedFromUrl = parseInfoFromTextBlock('', pageUrl || streamUrl, '');
    return {
      id: idMatch?.[1] || pIdMatch?.[1] || '',
      title: composeStandardTitle(parsedFromUrl),
      isLive: true,
      tabName: 'Đang Diễn Ra',
      url: pageUrl || TARGET_URL,
    };
  };

  const recordRealM3u8 = (streamUrl, headers = {}, pageUrl = '') => {
    if (!isM3u8Url(streamUrl)) return;
    const cleanUrl = streamUrl.trim();
    const chosenMeta = findBestMetaForStream(cleanUrl, pageUrl);

    if (!m3u8ByUrl.has(cleanUrl)) {
      m3u8ByUrl.set(cleanUrl, {
        matchId: chosenMeta.id || '',
        title: chosenMeta.title,
        isLive: Boolean(chosenMeta.isLive),
        tabName: chosenMeta.tabName || 'Đang Diễn Ra',
        matchPageUrl: chosenMeta.url || pageUrl || TARGET_URL,
        url: cleanUrl,
        headers: {
          'user-agent': headers['user-agent'] || deviceConfig.userAgent,
          referer: headers['referer'] || pageUrl || chosenMeta.url || TARGET_URL,
          origin: headers['origin'] || new URL(TARGET_URL).origin,
        },
      });
      log('M3U8', `[${chosenMeta.title}] Bắt được luồng .m3u8 thật: ${cleanUrl}`);
    } else {
      const existing = m3u8ByUrl.get(cleanUrl);
      const exParts = parseTitleParts(existing.title);
      const chParts = parseTitleParts(chosenMeta.title);
      existing.title = composeStandardTitle({
        hourDate: exParts.hourDate || chParts.hourDate,
        matchName: exParts.matchName || chParts.matchName,
        caster: exParts.caster || chParts.caster,
      });
      existing.matchId = chosenMeta.id || existing.matchId;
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

      recordRealM3u8(url, headers, page.url());
    });

    page.on('response', async (res) => {
      const url = res.url();
      if (apiMap.has(url)) {
        apiMap.get(url).status = res.status();
      }

      const reqHeaders = res.request().headers();
      recordRealM3u8(url, reqHeaders, page.url());

      const ct = (res.headers()['content-type'] || '').toLowerCase();
      if (res.ok() && (ct.includes('json') || isLikelyApi(url, res.request().resourceType()))) {
        try {
          const jsonData = await res.json();
          if (url.includes('live.json') && extractMatchListFromPayload(jsonData).length > 0) {
            liveJsonPayload = jsonData;
          }
          if (extractMatchListFromPayload(jsonData).length > 0) {
            apiPayloads.push(jsonData);
          }
        } catch {
          // Bỏ qua nếu không phải JSON hợp lệ
        }
      }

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
    log('INFO', 'Đang mở trang chính và dò cả tab Đang Diễn Ra lẫn Sắp Diễn Ra...');
    await page
      .goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS })
      .catch((err) => {
        log('WARN', `Trang chính tải chậm/lỗi: ${err.message}`);
      });
    await page.waitForTimeout(2500);

    const domLinksById = new Map();
    const allDomItems = [];

    const mergeDomBatch = (batch) => {
      for (const item of batch) {
        allDomItems.push(item);
        if (item.id && !domLinksById.has(item.id)) {
          domLinksById.set(item.id, item);
        }
      }
    };

    mergeDomBatch(await collectDomMatchLinks(page, TARGET_URL, ''));

    for (const tabLabel of ['Sắp Diễn Ra', 'Đang Diễn Ra']) {
      if (isDeadlineReached()) break;
      log('INFO', `Đang quét tab & cuộn danh sách: "${tabLabel}"...`);
      mergeDomBatch(await scrollAndCollectTabMatches(page, TARGET_URL, tabLabel));
    }

    if (!liveJsonPayload || extractMatchListFromPayload(liveJsonPayload).length === 0) {
      liveJsonPayload = await fetchLiveJsonReliably(context, page, LIVE_JSON_URL);
    }

    const payloadsForMatches = [
      ...(liveJsonPayload ? [liveJsonPayload] : []),
      ...apiPayloads,
    ];

    let matchesToVisit = buildAllMatchList(payloadsForMatches, TARGET_URL, domLinksById);

    const seenUrls = new Set(matchesToVisit.map((m) => m.url).filter(Boolean));
    for (let i = 0; i < allDomItems.length; i++) {
      const d = allDomItems[i];
      if (seenUrls.has(d.href)) continue;
      if (/truc-tiep|match|live|bong-da/i.test(d.href) || /\bvs\b/i.test(d.text)) {
        seenUrls.add(d.href);
        const parsed = parseInfoFromTextBlock(d.text, d.href, d.caster, d.tabName);
        matchesToVisit.push({
          id: d.id || `dom-${i + 1}`,
          title: composeStandardTitle(parsed),
          url: d.href,
          isLive: !parsed.isUpcoming,
          tabName: d.tabName || 'Đang Diễn Ra',
        });
      }
    }

    matchesToVisit = matchesToVisit.filter((m) => Boolean(m.url)).slice(0, MAX_MATCHES_TO_VISIT);
    for (const m of matchesToVisit) {
      if (m.id) metaByMatchId.set(m.id, m);
    }

    log('INFO', `Tổng số trận sẽ mở để dò thông tin và bắt .m3u8: ${matchesToVisit.length}`);

    for (const match of matchesToVisit) {
      if (isDeadlineReached()) {
        log('WARN', 'Đã chạm giới hạn thời gian chạy an toàn, dừng mở thêm trận.');
        break;
      }

      activeMatch = { ...match };
      const beforeCount = m3u8ByUrl.size;

      log('MATCH', `[${match.tabName}] Đang mở: "${match.title}" -> ${match.url}`);
      try {
        await page.goto(match.url, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS });
        await page.waitForTimeout(SETTLE_WAIT_MS);
        const refinedTitle = await extractMatchInfoFromOpenPage(page, activeMatch);
        activeMatch.title = refinedTitle;
        if (match.id) metaByMatchId.set(match.id, { ...activeMatch });
        await fastInteractPlayer(page);
      } catch (err) {
        log('WARN', `Lỗi/timeout khi mở trận "${match.title}": ${err.message}`);
      }

      const foundNew = m3u8ByUrl.size - beforeCount;
      scannedMatchesLog.push({
        id: match.id,
        title: activeMatch.title,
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
    groupName: GROUP_NAME,
    filterMode: 'no_filter_upcoming_and_live_tab_dom_api',
    m3u8StreamCount: m3u8Entries.length,
    apiCount: apiEndpoints.length,
    iframeCount: iframes.length,
    scannedMatches: scannedMatchesLog,
    apiEndpoints,
    iframes,
    m3u8Streams: m3u8Entries,
  };

  const m3uContent =
    m3u8Entries.length > 0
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

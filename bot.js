import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright';

async function loadConfig() {
  const configPath = path.resolve('config.json');
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const FILE_CFG = await loadConfig();

const TARGET_URL =
  process.env.TARGET_URL || FILE_CFG.targetUrl || 'https://giovang.hair';
const LIVE_JSON_URL =
  process.env.LIVE_JSON_URL ||
  FILE_CFG.liveJsonUrl ||
  'https://live-api.keonhacaitp.one/storage/livestream/live.json';

const MAX_MATCHES_TO_VISIT = Number(process.env.MAX_MATCHES || FILE_CFG.maxMatches || 40);
const MAX_TOTAL_RUNTIME_MS = Number(process.env.MAX_RUNTIME_MS || FILE_CFG.maxRuntimeMs || 240000);
const GOTO_TIMEOUT_MS = Number(process.env.GOTO_TIMEOUT_MS || FILE_CFG.gotoTimeoutMs || 25000);
const SETTLE_WAIT_MS = Number(process.env.SETTLE_WAIT_MS || FILE_CFG.settleWaitMs || 2000);
const MAX_PAST_HOURS = Number(process.env.MAX_PAST_HOURS || FILE_CFG.maxPastHours || 3.5);
const KEEP_UPCOMING_HOURS = Number(
  process.env.KEEP_UPCOMING_HOURS || FILE_CFG.keepUpcomingHours || 18
);

const GROUP_NAME = process.env.M3U_GROUP_NAME || FILE_CFG.groupName || 'Giờ Vàng TV';

const PLAYER_SELECTORS = [
  'video',
  'iframe',
  '.jwplayer',
  '.vjs-tech',
  'button[class*="play"]',
  '[class*="play"]',
];

const NON_MATCH_PATH_REGEX =
  /\/(?:tin-bong-da|livescore|nhan-dinh|ket-qua|lich-thi-dau|bang-xep-hang|bxh|top-nha-cai|rap-phim|chat-box|thong-so|trang-chu)(?:\/|$|\?)/i;

const NON_FOOTBALL_WORDS = [
  'nfl',
  'american football',
  'bong bau duc',
  'chiefs',
  'kansas city chiefs',
  'rams',
  'los angeles rams',
  '49ers',
  'cowboys',
  'eagles',
  'bills',
  'ravens',
  'bengals',
  'dolphins',
  'packers',
  'lions',
  'vikings',
  'steelers',
  'bong ro',
  'basketball',
  'nba',
  'pba',
  'vo thuat',
  'mma',
  'ufc',
  'boxing',
  'quyen anh',
  'esport',
  'e-sport',
  'lol',
  'lien minh huyen thoai',
  'dota',
  'cs2',
  'csgo',
  'valorant',
  'pubg',
  'tennis',
  'quan vot',
  'cau long',
  'badminton',
  'bong chuyen',
  'volleyball',
  'bong ban',
  'ping pong',
  'dua xe',
  'f1',
  'motogp',
  'snooker',
  'bida',
  'pool',
];

const FOOTBALL_HINTS = [
  'bong da',
  'football',
  'soccer',
  'afc',
  'v-league',
  'vleague',
  'premier league',
  'la liga',
  'serie a',
  'bundesliga',
  'ligue 1',
  'champions league',
  'europa league',
  'world cup',
  'euro',
  'aff',
  'sea games',
  'u17',
  'u19',
  'u20',
  'u21',
  'u22',
  'u23',
  'fc',
  'sc',
  'cf',
  'united',
  'city',
  'athletic',
  'atletico',
  'real madrid',
  'barcelona',
  'arsenal',
  'chelsea',
  'liverpool',
  'tottenham',
  'milan',
  'inter',
  'juventus',
  'napoli',
  'bayern',
  'dortmund',
  'psg',
  'hiep',
  'phut',
  'ft',
  'ht',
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
  'rap phim',
  'chat box',
  'thong so',
  'bxh',
  'lich thi dau',
  'ket qua',
  'trang chu',
  'top nha cai',
  'doi thuong',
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

function slugify(text = '') {
  return normalizeText(text)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function cleanLabel(text = '') {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/,/g, ' -')
    .trim();
}

function sanitizeLogoUrl(rawUrl = '') {
  const cleaned = String(rawUrl || '')
    .replace(/\\\//g, '/')
    .replace(/"/g, '&quot;')
    .trim();
  if (!cleaned) return '';
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return '';
}

function isFootballItem(item = null, contextText = '') {
  const sportRaw = String(
    item?.sport ||
      item?.sport_type ||
      item?.sport_name ||
      item?.category ||
      item?.category_name ||
      item?.type ||
      item?.league?.sport ||
      item?.league?.type ||
      ''
  ).trim();

  const sportNorm = normalizeText(sportRaw);
  if (sportNorm) {
    if (NON_FOOTBALL_WORDS.some((w) => sportNorm.includes(w))) {
      return false;
    }
    if (
      sportNorm.includes('bong da') ||
      sportNorm.includes('football') ||
      sportNorm.includes('soccer')
    ) {
      return true;
    }
  }

  const combinedNorm = normalizeText(
    `${contextText} ${item?.league?.title || ''} ${item?.teams?.home?.name || ''} ${item?.teams?.away?.name || ''} ${item?.title || ''}`
  );

  if (!combinedNorm) return false;

  if (
    NON_FOOTBALL_WORDS.some((w) =>
      new RegExp(`(?:^|\\b)${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\b|$)`, 'i').test(
        combinedNorm
      )
    )
  ) {
    return false;
  }

  if (
    FOOTBALL_HINTS.some((h) =>
      new RegExp(`(?:^|\\b)${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\b|$)`, 'i').test(
        combinedNorm
      )
    )
  ) {
    return true;
  }

  return false;
}

function isLikelyMatchUrl(rawUrl = '', cardText = '') {
  const str = String(rawUrl || '').trim();
  if (!str) return false;
  if (NON_MATCH_PATH_REGEX.test(str)) return false;

  try {
    const u = new URL(str);
    if (NON_MATCH_PATH_REGEX.test(u.pathname)) return false;
    const pathClean = u.pathname.replace(/\/+$/, '');
    if (!pathClean || pathClean === '/') return false;
    if (/truc-tiep|match|stream|fixture|event/i.test(pathClean)) return true;
    if (/[-/]\d{5,}$/.test(pathClean) || /[-/][a-f0-9]{12,}$/i.test(pathClean)) return true;
    if (/\bvs\b/i.test(cardText) && pathClean.split('/').filter(Boolean).length >= 1) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isValidCasterCandidate(name = '') {
  const cleaned = cleanLabel(name);
  if (!cleaned || cleaned.length < 2 || cleaned.length > 48) return false;
  const norm = normalizeText(cleaned);
  if (NON_CASTER_WORDS.has(norm)) return false;
  if (/^\d+([:/-]\d+)*$/.test(cleaned)) return false;
  if (/^[a-f0-9]{16,}$/i.test(cleaned)) return false;
  if (/\bvs\b/i.test(cleaned)) return false;
  return true;
}

function stripTrailingCodeAndDateFromTeam(rawName = '') {
  let s = cleanLabel(rawName);
  if (!s) return '';

  s = s.replace(/\b[a-f0-9]{12,}\b/gi, ' ');
  s = s.replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ');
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

function formatHourDate(rawDate = '', rawTime = '', rawDayMonth = '') {
  let datePart = '';
  const dmSource = String(rawDayMonth || rawDate || '').replace(/\\\//g, '/');
  const dMatch = dmSource.match(/(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?/);
  if (dMatch) {
    datePart = `${dMatch[1].padStart(2, '0')}/${dMatch[2].padStart(2, '0')}`;
  }

  let timePart = '';
  const tMatch = String(rawTime || '').match(/(\d{1,2}:\d{2})(?::\d{2})?/);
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

function formatSingleBlvTag(rawBlv = '') {
  const s = cleanLabel(rawBlv)
    .replace(/^(?:fan\s+[^:]+:|trung\s+lập\s*:)/i, '')
    .replace(/^blv[-_\s]*/i, '')
    .replace(/\+/g, ' + ')
    .replace(/[-_]+/g, ' ')
    .trim();
  if (!s) return '';
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractCasterList(item) {
  const result = [];
  const seen = new Set();

  const pushCaster = (val) => {
    const formatted = formatSingleBlvTag(val);
    if (!formatted || !isValidCasterCandidate(formatted)) return;
    const key = normalizeText(formatted);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(formatted);
    }
  };

  if (Array.isArray(item?.blv) && item.blv.length > 0) {
    for (const b of item.blv) {
      const raw = typeof b === 'string' ? b : b?.name || b?.nickname || b?.title || '';
      pushCaster(raw);
    }
  }

  const singleCandidates = [
    item?.caster?.name,
    item?.caster?.nickname,
    item?.caster?.title,
    item?.blv?.name,
    item?.blv?.nickname,
    item?.blv?.title,
    item?.commentator?.name,
    item?.commentator?.title,
    typeof item?.blv === 'string' ? item.blv : '',
    item?.caster_name,
    item?.commentator,
    item?.streamer?.name,
    item?.streamer,
  ];
  for (const c of singleCandidates) {
    const val = typeof c === 'string' ? c : c?.name || c?.nickname || c?.title || '';
    if (val) pushCaster(val);
  }

  return result;
}

function extractStreamCasterMapFromItem(item) {
  const streamToCaster = new Map();
  if (!item || typeof item !== 'object') return streamToCaster;

  const inspectList = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue;
      const rawCaster =
        entry?.blv?.name ||
        entry?.blv?.nickname ||
        (typeof entry?.blv === 'string' ? entry.blv : '') ||
        entry?.caster?.name ||
        entry?.caster_name ||
        entry?.name ||
        entry?.title ||
        '';
      const formatted = formatSingleBlvTag(rawCaster);
      if (!formatted || !isValidCasterCandidate(formatted)) continue;

      const candidates = [
        entry?.url,
        entry?.m3u8,
        entry?.stream,
        entry?.stream_url,
        entry?.link,
        entry?.hls,
        entry?.id,
      ];
      for (const c of candidates) {
        if (typeof c === 'string' && c.trim()) {
          streamToCaster.set(c.trim(), formatted);
        } else if (typeof c === 'number') {
          streamToCaster.set(String(c), formatted);
        }
      }
    }
  };

  inspectList(item?.blv);
  inspectList(item?.streams);
  inspectList(item?.links);
  inspectList(item?.channels);
  return streamToCaster;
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

function isExplicitlyFinishedItem(item, contextText = '') {
  const statusUpper = String(
    item?.status_code || item?.status || item?.state || item?.match_status || ''
  ).toUpperCase();

  if (
    item?.is_finished === true ||
    item?.finished === true ||
    item?.ended === true ||
    item?.is_ended === true ||
    item?.closed === true ||
    ['FINISHED', 'ENDED', 'FT', 'FULL_TIME', 'CLOSED', 'CANCELLED', 'CANCELED', 'EXPIRED'].includes(
      statusUpper
    )
  ) {
    return true;
  }

  const normCtx = normalizeText(contextText);
  if (/\b(het gio|da ket thuc|ket thuc|full time)\b/.test(normCtx)) {
    return true;
  }

  return false;
}

function isLiveMatchItem(item, contextText = '') {
  if (isExplicitlyFinishedItem(item, contextText)) return false;

  if (
    item?.is_live === true ||
    item?.live === true ||
    item?.is_online === true ||
    item?.online === true ||
    ['LIVE', 'ONGOING', 'IN_PLAY', 'INPLAY', 'ONLINE'].includes(
      String(item?.status_code || item?.status || item?.state || '').toUpperCase()
    )
  ) {
    return true;
  }

  const normCtx = normalizeText(contextText);
  if (/\b(dang dien ra|truc tiep|live)\b/.test(normCtx) && !/sap dien ra/.test(normCtx)) {
    return true;
  }

  return false;
}

function parseHourDateToVnMs(hourDate = '', nowMs = Date.now()) {
  const str = String(hourDate || '').trim();
  if (!str) return null;

  const vnNow = new Date(nowMs + 7 * 60 * 60 * 1000);
  const curYear = vnNow.getUTCFullYear();
  const curMonth = vnNow.getUTCMonth() + 1;
  const curDay = vnNow.getUTCDate();

  const fullMatch = str.match(/(\d{1,2}):(\d{2})\s+(\d{1,2})\/(\d{1,2})/);
  if (fullMatch) {
    const hh = Number(fullMatch[1]);
    const mi = Number(fullMatch[2]);
    const dd = Number(fullMatch[3]);
    const mo = Number(fullMatch[4]);
    if (hh > 23 || mi > 59 || dd < 1 || dd > 31 || mo < 1 || mo > 12) return null;

    let year = curYear;
    if (curMonth === 12 && mo === 1) year = curYear + 1;
    else if (curMonth === 1 && mo === 12) year = curYear - 1;

    return Date.UTC(year, mo - 1, dd, hh - 7, mi, 0, 0);
  }

  const timeOnly = str.match(/^(\d{1,2}):(\d{2})$/);
  if (timeOnly) {
    const hh = Number(timeOnly[1]);
    const mi = Number(timeOnly[2]);
    if (hh > 23 || mi > 59) return null;
    const candidateMs = Date.UTC(curYear, curMonth - 1, curDay, hh - 7, mi, 0, 0);
    const diffHours = (nowMs - candidateMs) / (1000 * 60 * 60);
    if (diffHours > 16) {
      return candidateMs + 24 * 60 * 60 * 1000;
    }
    if (diffHours < -16) {
      return candidateMs - 24 * 60 * 60 * 1000;
    }
    return candidateMs;
  }

  return null;
}

function evaluateMatchFreshness({
  item = null,
  hourDate = '',
  isLive = false,
  contextText = '',
  hasLiveStream = false,
  nowMs = Date.now(),
}) {
  if (isExplicitlyFinishedItem(item, contextText) && !hasLiveStream) {
    return { keep: false, reason: 'ended_status_on_web' };
  }

  const matchStartMs = parseHourDateToVnMs(hourDate, nowMs);
  if (matchStartMs !== null) {
    const elapsedHours = (nowMs - matchStartMs) / (1000 * 60 * 60);

    const effectivePastLimit =
      hasLiveStream || isLive ? MAX_PAST_HOURS + 2 : MAX_PAST_HOURS;

    if (elapsedHours > effectivePastLimit) {
      return {
        keep: false,
        reason: `stale_past_${elapsedHours.toFixed(1)}h_limit_${effectivePastLimit}h`,
      };
    }

    if (!isLive && !hasLiveStream && elapsedHours < -KEEP_UPCOMING_HOURS) {
      return {
        keep: false,
        reason: `too_far_future_${Math.abs(elapsedHours).toFixed(1)}h`,
      };
    }
  }

  return { keep: true, reason: isLive || hasLiveStream ? 'online_or_fresh' : 'within_window' };
}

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

function getSortTimestampFromHourDate(hourDate = '') {
  const fullMatch = String(hourDate || '').match(/(\d{1,2}):(\d{2})\s+(\d{1,2})\/(\d{1,2})/);
  if (fullMatch) {
    const hh = Number(fullMatch[1]);
    const mi = Number(fullMatch[2]);
    const dd = Number(fullMatch[3]);
    const mo = Number(fullMatch[4]);
    return mo * 1000000 + dd * 10000 + hh * 100 + mi;
  }

  const dateOnly = String(hourDate || '').match(/(\d{1,2})\/(\d{1,2})/);
  if (dateOnly) {
    const dd = Number(dateOnly[1]);
    const mo = Number(dateOnly[2]);
    return mo * 1000000 + dd * 10000 + 2359;
  }

  const timeOnly = String(hourDate || '').match(/(\d{1,2}):(\d{2})/);
  if (timeOnly) {
    const hh = Number(timeOnly[1]);
    const mi = Number(timeOnly[2]);
    return 99990000 + hh * 100 + mi;
  }

  return Number.MAX_SAFE_INTEGER;
}

function buildMetaFromApiItem(item, baseUrl) {
  const origin = new URL(baseUrl).origin;
  const id = String(item?.id || item?.match_id || '').trim();
  const fi = String(item?.fi || '').trim();

  let hourDate = formatHourDate(
    item?.date || item?.match_date || item?.start_date || '',
    item?.time || item?.match_time || item?.start_time || '',
    item?.day_month || ''
  );

  if (!hourDate) {
    hourDate = extractTimeDateFromTimestamp(
      item?.time_start ||
        item?.timestamp ||
        item?.start_timestamp ||
        item?.kickoff ||
        item?.start_at
    );
  }

  const homeRaw =
    item?.teams?.home?.name || item?.home_name || item?.homeTeam || item?.home?.name || '';
  const awayRaw =
    item?.teams?.away?.name || item?.away_name || item?.awayTeam || item?.away?.name || '';
  const home = stripTrailingCodeAndDateFromTeam(homeRaw);
  const away = stripTrailingCodeAndDateFromTeam(awayRaw);
  const leagueTitle = cleanLabel(item?.league?.title || '');
  const leagueLogo = sanitizeLogoUrl(
    item?.league?.icon || item?.league?.logo || item?.league_icon || item?.league_logo || ''
  );

  let matchName = '';
  if (home && away) {
    if (normalizeText(home) === normalizeText(away)) {
      matchName =
        leagueTitle && normalizeText(leagueTitle) !== normalizeText(home)
          ? `${home} - ${leagueTitle}`
          : home;
    } else {
      matchName = `${home} vs ${away}`;
    }
  } else {
    matchName =
      home ||
      away ||
      cleanLabel(item?.title || item?.match_title || item?.name || leagueTitle || '');
  }

  const casterList = extractCasterList(item);
  const streamCasterMap = extractStreamCasterMapFromItem(item);
  const caster = casterList[0] || '';

  const homeSlug = item?.teams?.home?.slug || slugify(home);
  const awaySlug = item?.teams?.away?.slug || slugify(away);
  const dmSlug = hourDate.match(/(\d{2})\/(\d{2})/);
  const dayMonthSlug = dmSlug ? `${dmSlug[1]}-${dmSlug[2]}` : '';

  let constructedUrl = '';
  if (homeSlug && awaySlug && dayMonthSlug && id) {
    constructedUrl = `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${dayMonthSlug}-${id}`;
  } else if (homeSlug && awaySlug && id) {
    constructedUrl = `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${id}`;
  }

  const isLive = isLiveMatchItem(item);
  const isFinished = isExplicitlyFinishedItem(item);

  return {
    id,
    fi,
    home,
    away,
    homeSlug,
    awaySlug,
    hourDate,
    matchName,
    leagueTitle,
    leagueLogo,
    caster,
    casterList,
    streamCasterMap,
    constructedUrl,
    isLive,
    isFinished,
    rawItem: item,
    title: composeStandardTitle({ hourDate, matchName, caster }),
  };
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

  let caster = isValidCasterCandidate(domCaster) ? formatSingleBlvTag(domCaster) : '';
  if (!caster && text) {
    const blvMatch = text.match(
      /(?:BLV|Caster|Bình luận viên)\s*[:\-]?\s*([A-Za-zÀ-ỹ0-9_.\s+/]{2,32})/i
    );
    if (blvMatch && isValidCasterCandidate(blvMatch[1])) {
      caster = formatSingleBlvTag(blvMatch[1]);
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

function extractMatchIdFromUrl(urlStr = '') {
  const hexMatch = String(urlStr || '').match(/[-/]([a-f0-9]{24})(?:[/?#]|$)/i);
  if (hexMatch) return hexMatch[1];
  const alnumMatch = String(urlStr || '').match(/[-/]([a-z0-9]{10,24})(?:[/?#]|$)/i);
  if (alnumMatch && !/^\d{2}-\d{2}$/.test(alnumMatch[1])) return alnumMatch[1];
  const numMatch = String(urlStr || '').match(/[-/](\d{5,})(?:[/?#]|$)/);
  if (numMatch) return numMatch[1];
  return '';
}

function resolveMatchUrlFromApiMeta(apiMeta, item, baseUrl, domLinksById) {
  const origin = new URL(baseUrl).origin;

  const rawUrl =
    item?.url ||
    item?.match_url ||
    item?.link ||
    item?.web_url ||
    item?.stream_url ||
    '';
  if (typeof rawUrl === 'string' && rawUrl.trim() && !isM3u8Url(rawUrl)) {
    const trimmed = rawUrl.trim();
    const resolved = trimmed.startsWith('http')
      ? trimmed
      : `${origin}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
    if (isLikelyMatchUrl(resolved, apiMeta.matchName)) {
      return resolved;
    }
  }

  if (apiMeta.id && domLinksById.has(apiMeta.id)) {
    return domLinksById.get(apiMeta.id).href;
  }
  if (apiMeta.fi && domLinksById.has(apiMeta.fi)) {
    return domLinksById.get(apiMeta.fi).href;
  }

  const hSlug = apiMeta.homeSlug;
  const aSlug = apiMeta.awaySlug;
  if (hSlug && aSlug) {
    for (const [, candidate] of domLinksById.entries()) {
      const hrefLow = candidate.href.toLowerCase();
      if (hrefLow.includes(hSlug) && hrefLow.includes(aSlug)) {
        return candidate.href;
      }
    }
  }

  return apiMeta.constructedUrl || '';
}

function buildAllMatchList(payloads, baseUrl, domLinksById = new Map(), apiMetaRegistry = new Map(), nowMs = Date.now()) {
  const payloadList = Array.isArray(payloads) ? payloads : [payloads];
  const combinedItems = [];
  for (const pl of payloadList) {
    for (const row of extractMatchListFromPayload(pl)) {
      combinedItems.push(row);
    }
  }

  const matches = [];
  const seenKeys = new Set();
  let filteredOutCount = 0;
  let nonFootballCount = 0;

  for (let idx = 0; idx < combinedItems.length; idx++) {
    const item = combinedItems[idx];
    const apiMeta = buildMetaFromApiItem(item, baseUrl);
    const id = apiMeta.id || `api-${idx + 1}`;
    const domItem =
      (apiMeta.id && domLinksById.get(apiMeta.id)) ||
      (apiMeta.fi && domLinksById.get(apiMeta.fi)) ||
      null;

    const domParsed = domItem
      ? parseInfoFromTextBlock(domItem.text, domItem.href, domItem.caster, domItem.tabName)
      : null;

    const mergedHourDate = apiMeta.hourDate || domParsed?.hourDate || '';
    const mergedMatchName = apiMeta.matchName || domParsed?.matchName || '';
    const mergedCaster = domParsed?.caster || apiMeta.caster || '';
    const mergedLeagueLogo = apiMeta.leagueLogo || sanitizeLogoUrl(domItem?.leagueLogo || '');
    const mergedIsLive =
      apiMeta.isLive ||
      (domItem ? isLiveMatchItem(item, domItem.text) : false);

    const contextCombined = `${domItem?.text || ''} ${domItem?.tabName || ''} ${mergedMatchName} ${apiMeta.leagueTitle}`;
    if (!isFootballItem(item, contextCombined)) {
      nonFootballCount++;
      log(
        'FILTER_SPORT',
        `Bỏ mục không phải bóng đá: [${mergedHourDate || 'Chưa rõ giờ'}] ${mergedMatchName || id}`
      );
      continue;
    }

    const freshness = evaluateMatchFreshness({
      item,
      hourDate: mergedHourDate,
      isLive: mergedIsLive,
      contextText: `${domItem?.text || ''} ${domItem?.tabName || ''}`,
      hasLiveStream: false,
      nowMs,
    });

    if (!freshness.keep) {
      filteredOutCount++;
      log(
        'FILTER',
        `Bỏ trận cũ/không hoạt động (${freshness.reason}): [${mergedHourDate || 'Chưa rõ giờ'}] ${mergedMatchName || id}`
      );
      continue;
    }

    const title = composeStandardTitle({
      hourDate: mergedHourDate,
      matchName: mergedMatchName,
      caster: mergedCaster,
    });

    const tabName = domItem?.tabName || (mergedIsLive ? 'Đang Diễn Ra' : 'Sắp Diễn Ra');
    const matchUrl = resolveMatchUrlFromApiMeta(apiMeta, item, baseUrl, domLinksById);

    const record = {
      id,
      fi: apiMeta.fi,
      hourDate: mergedHourDate,
      matchName: mergedMatchName,
      leagueTitle: apiMeta.leagueTitle || '',
      leagueLogo: mergedLeagueLogo,
      casterList: apiMeta.casterList,
      streamCasterMap: apiMeta.streamCasterMap,
      streamIndex: 0,
      title,
      isLive: mergedIsLive,
      tabName,
      url: matchUrl || '',
      freshnessReason: freshness.reason,
      rawItem: item,
    };

    if (apiMeta.id) apiMetaRegistry.set(apiMeta.id, record);
    if (apiMeta.fi) apiMetaRegistry.set(apiMeta.fi, record);
    if (matchUrl) apiMetaRegistry.set(matchUrl, record);

    const dedupKey = apiMeta.id
      ? `id:${apiMeta.id}`
      : `meta:${normalizeText(mergedMatchName)}|${mergedHourDate}|${matchUrl}`;
    if (!seenKeys.has(dedupKey)) {
      seenKeys.add(dedupKey);
      matches.push(record);
    }
  }

  if (nonFootballCount > 0) {
    log('INFO', `Đã lọc bỏ ${nonFootballCount} mục không thuộc Bóng Đá.`);
  }
  if (filteredOutCount > 0) {
    log('INFO', `Đã lọc bỏ ${filteredOutCount} trận quá giờ lâu hoặc đã kết thúc trên web.`);
  }

  return matches;
}

function buildM3uContent(m3u8Entries, fallbackUserAgent) {
  const sortedEntries = [...m3u8Entries].sort((a, b) => {
    const aParts = parseTitleParts(a.title);
    const bParts = parseTitleParts(b.title);
    const aKey = getSortTimestampFromHourDate(aParts.hourDate || a.hourDate || '');
    const bKey = getSortTimestampFromHourDate(bParts.hourDate || b.hourDate || '');
    if (aKey !== bKey) return aKey - bKey;
    return String(a.title || '').localeCompare(String(b.title || ''), 'vi');
  });

  const lines = ['#EXTM3U'];
  for (const item of sortedEntries) {
    const title = cleanLabel(item.title || '[Chưa rõ giờ] Trận bóng đá [ Chưa rõ BLV ]');
    const logo = sanitizeLogoUrl(item.leagueLogo || '');
    const logoAttr = logo ? ` tvg-logo="${logo}"` : '';
    const ua = item.headers?.['user-agent'] || fallbackUserAgent;
    const referer = item.headers?.referer;
    const origin = item.headers?.origin;

    lines.push(`#EXTINF:-1${logoAttr} group-title="${GROUP_NAME}",${title}`);
    if (ua) lines.push(`#EXTVLCOPT:http-user-agent=${ua}`);
    if (referer) lines.push(`#EXTVLCOPT:http-referrer=${referer}`);
    if (origin) lines.push(`#EXTHTTP:{"origin":"${origin}"}`);
    lines.push(item.url);
  }
  return `${lines.join('\n')}\n`;
}

async function fetchLiveJsonFast(context, url) {
  try {
    const res = await context.request.get(url, { timeout: 10000 });
    if (res.ok()) {
      const json = await res.json();
      if (extractMatchListFromPayload(json).length > 0) {
        log('INFO', `Lấy dữ liệu nhanh từ LIVE_JSON_URL qua context.request: ${url}`);
        return json;
      }
    }
  } catch (err) {
    log('WARN', `context.request lỗi khi đọc live.json: ${err.message}`);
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
        log('INFO', `Lấy dữ liệu từ LIVE_JSON_URL qua Node fetch: ${url}`);
        return json;
      }
    }
  } catch (err) {
    log('WARN', `Node fetch lỗi khi đọc live.json: ${err.message}`);
  }

  return null;
}

async function clickFootballCategoryTab(targetPage) {
  const candidates = ['Bóng Đá', 'Bóng đá', 'Football'];
  for (const label of candidates) {
    const loc = targetPage
      .locator('button, a, div, span, li')
      .filter({ hasText: new RegExp(`^\\s*(?:live\\s*)?${label}\\s*$`, 'i') })
      .first();

    if ((await loc.count().catch(() => 0)) > 0) {
      await loc.click({ timeout: 2500, force: true }).catch(() => {});
      await targetPage.waitForTimeout(900);
      log('INFO', `Đã bấm chọn tab thể thao: "${label}"`);
      return true;
    }
  }

  const partialLoc = targetPage
    .locator('button, a, div, span, li')
    .filter({ hasText: /bóng đá|football/i })
    .first();

  if ((await partialLoc.count().catch(() => 0)) > 0) {
    await partialLoc.click({ timeout: 2500, force: true }).catch(() => {});
    await targetPage.waitForTimeout(900);
    log('INFO', 'Đã bấm chọn tab chứa từ khóa Bóng Đá.');
    return true;
  }

  return false;
}

async function collectDomMatchLinks(targetPage, baseUrl, currentTabName = '') {
  const origin = new URL(baseUrl).origin;
  return await targetPage.evaluate(
    ({ originStr, tabLabel, nonMatchPatternStr }) => {
      const nonMatchRegex = new RegExp(nonMatchPatternStr, 'i');
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      const items = [];
      const seen = new Set();

      for (const a of anchors) {
        const rawHref = (a.getAttribute('href') || '').trim();
        if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;
        if (/\.m3u8(\?|$)/i.test(rawHref)) continue;
        if (nonMatchRegex.test(rawHref)) continue;

        let fullUrl = '';
        try {
          fullUrl = new URL(rawHref, originStr).href;
        } catch {
          continue;
        }

        const u = new URL(fullUrl);
        if (u.origin !== originStr) continue;
        if (nonMatchRegex.test(u.pathname)) continue;
        const pathClean = u.pathname.replace(/\/+$/, '');
        if (!pathClean || pathClean === '/') continue;

        const cardEl =
          a.closest('[class*="match"], [class*="card"], [class*="item"], li, tr, article') || a;
        const cardText = (cardEl.innerText || cardEl.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        const linkText = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
        const text = cardText.length >= linkText.length ? cardText : linkText;

        const hasMatchHint =
          /truc-tiep|match|stream|fixture|event/i.test(pathClean) ||
          /[-/]\d{5,}$/.test(pathClean) ||
          /[-/][a-f0-9]{12,}$/i.test(pathClean) ||
          /\bvs\b/i.test(text);
        if (!hasMatchHint) continue;

        let leagueLogo = '';
        const imgs = Array.from(cardEl.querySelectorAll('img[src]'));
        for (const img of imgs) {
          const src = (img.getAttribute('src') || '').trim();
          if (!src) continue;
          const low = src.toLowerCase();
          if (low.includes('league') || low.includes('giai') || low.includes('cup')) {
            leagueLogo = src;
            break;
          }
        }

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

        const hexMatch = fullUrl.match(/[-/]([a-f0-9]{24})(?:[/?#]|$)/i);
        const alnumMatch = fullUrl.match(/[-/]([a-z0-9]{10,24})(?:[/?#]|$)/i);
        const numMatch = fullUrl.match(/[-/](\d{5,})(?:[/?#]|$)/);
        const id =
          (hexMatch && hexMatch[1]) ||
          (alnumMatch && !/^\d{2}-\d{2}$/.test(alnumMatch[1]) ? alnumMatch[1] : '') ||
          (numMatch && numMatch[1]) ||
          '';

        const inferredTab =
          tabLabel ||
          (/sắp diễn ra|upcoming/i.test(cardText) ? 'Sắp Diễn Ra' : 'Đang Diễn Ra');

        if (!seen.has(fullUrl)) {
          seen.add(fullUrl);
          items.push({ id, href: fullUrl, text, caster, leagueLogo, tabName: inferredTab });
        }
      }
      return items;
    },
    {
      originStr: origin,
      tabLabel: currentTabName,
      nonMatchPatternStr: NON_MATCH_PATH_REGEX.source,
    }
  );
}

async function scrollAndCollectTabMatches(targetPage, baseUrl, tabLabel) {
  const collected = [];
  const tabLoc = targetPage
    .locator('button, a, div, span')
    .filter({ hasText: new RegExp(tabLabel, 'i') })
    .first();

  if ((await tabLoc.count().catch(() => 0)) > 0) {
    await tabLoc.click({ timeout: 2200, force: true }).catch(() => {});
    await targetPage.waitForTimeout(800);
  }

  for (let step = 0; step < 2; step++) {
    if (step > 0) {
      await targetPage.evaluate(() => window.scrollBy(0, 1200)).catch(() => {});
      await targetPage.waitForTimeout(500);
    }
    const batch = await collectDomMatchLinks(targetPage, baseUrl, tabLabel);
    for (const item of batch) {
      collected.push(item);
    }
  }

  return collected;
}

async function detectActiveCasterOnPage(targetPage) {
  return await targetPage
    .evaluate(() => {
      const activeSelectors = [
        'button[class*="active"]',
        'a[class*="active"]',
        '[class*="blv"][class*="active"]',
        '[class*="caster"][class*="active"]',
        '[aria-selected="true"]',
        '[aria-pressed="true"]',
        'button[class*="bg-blue"], button[class*="primary"], span[class*="active"]',
      ];
      for (const sel of activeSelectors) {
        const nodes = Array.from(document.querySelectorAll(sel));
        for (const el of nodes) {
          const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt && txt.length >= 2 && txt.length <= 24 && !/\bvs\b/i.test(txt)) {
            return txt;
          }
        }
      }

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
          const candidate = (m ? m[1] : txt).trim();
          if (candidate && !/\bvs\b/i.test(candidate)) {
            return candidate;
          }
        }
      }

      return '';
    })
    .catch(() => '');
}

async function extractMatchInfoFromOpenPage(targetPage, fallbackMatch, apiMetaRegistry) {
  const currentUrl = targetPage.url();
  const urlId = extractMatchIdFromUrl(currentUrl) || fallbackMatch?.id || '';
  const apiMatch =
    (urlId && apiMetaRegistry.get(urlId)) ||
    apiMetaRegistry.get(currentUrl) ||
    (fallbackMatch?.url && apiMetaRegistry.get(fallbackMatch.url)) ||
    null;

  const activeDomCaster = await detectActiveCasterOnPage(targetPage);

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
        .slice(0, 1400);

      let domLeagueLogo = '';
      const imgs = Array.from(document.querySelectorAll('img[src]'));
      for (const img of imgs) {
        const src = (img.getAttribute('src') || '').trim();
        if (!src) continue;
        const low = src.toLowerCase();
        if (low.includes('league') || low.includes('giai') || low.includes('cup')) {
          domLeagueLogo = src;
          break;
        }
      }

      return { title, h1, timeEls, bodySample, domLeagueLogo };
    })
    .catch(() => ({ title: '', h1: '', timeEls: '', bodySample: '', domLeagueLogo: '' }));

  const combinedText = `${pageSnapshot.timeEls} | ${pageSnapshot.h1} | ${pageSnapshot.title} | ${pageSnapshot.bodySample}`;
  const parsed = parseInfoFromTextBlock(
    combinedText,
    fallbackMatch?.url || currentUrl,
    activeDomCaster,
    fallbackMatch?.tabName || ''
  );

  const apiParts = parseTitleParts(apiMatch?.title || '');
  const currentParts = parseTitleParts(fallbackMatch?.title || '');

  const casterList =
    (apiMatch?.casterList?.length ? apiMatch.casterList : null) ||
    (fallbackMatch?.casterList?.length ? fallbackMatch.casterList : null) ||
    [];

  const chosenCaster =
    (isValidCasterCandidate(activeDomCaster) ? formatSingleBlvTag(activeDomCaster) : '') ||
    casterList[0] ||
    apiParts.caster ||
    currentParts.caster ||
    parsed.caster;

  const leagueLogo = sanitizeLogoUrl(
    apiMatch?.leagueLogo || fallbackMatch?.leagueLogo || pageSnapshot.domLeagueLogo || ''
  );

  const isFinishedOnPage = isExplicitlyFinishedItem(null, combinedText);
  const isLiveOnPage = isLiveMatchItem(null, combinedText);

  return {
    title: composeStandardTitle({
      hourDate: apiParts.hourDate || currentParts.hourDate || parsed.hourDate,
      matchName:
        apiParts.matchName ||
        currentParts.matchName ||
        parsed.matchName ||
        cleanMatchName(pageSnapshot.h1),
      caster: chosenCaster,
    }),
    casterList,
    streamCasterMap: apiMatch?.streamCasterMap || fallbackMatch?.streamCasterMap || new Map(),
    leagueLogo,
    isFinishedOnPage,
    isLiveOnPage,
  };
}

async function readExistingM3uIfAny(filePath) {
  try {
    const content = await fs.readFile(filePath, 'utf8');
    if (content && content.includes('#EXTINF:-1')) {
      return content;
    }
  } catch {
    // Không có file cũ
  }
  return null;
}

async function main() {
  const startTime = Date.now();
  const isDeadlineReached = () => Date.now() - startTime >= MAX_TOTAL_RUNTIME_MS;

  log(
    'INFO',
    `Bắt đầu chạy bot CHỈ BÓNG ĐÁ (timeout=${GOTO_TIMEOUT_MS}ms, lọc quá giờ ${MAX_PAST_HOURS}h). Target URL: ${TARGET_URL}`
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
  const apiMetaRegistry = new Map();
  const m3u8ByUrl = new Map();
  const matchStreamCounter = new Map();
  const matchAssignedCasters = new Map();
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

  const findBestMetaForStream = (streamUrl, pageUrl, snapshotMatch = null) => {
    const pageId = extractMatchIdFromUrl(pageUrl);
    if (pageId && apiMetaRegistry.has(pageId)) {
      const reg = apiMetaRegistry.get(pageId);
      if (snapshotMatch && snapshotMatch.id === reg.id && snapshotMatch.selectedCasterOverride) {
        return { ...reg, selectedCasterOverride: snapshotMatch.selectedCasterOverride };
      }
      return reg;
    }
    if (pageUrl && apiMetaRegistry.has(pageUrl)) {
      const reg = apiMetaRegistry.get(pageUrl);
      if (snapshotMatch && snapshotMatch.url === reg.url && snapshotMatch.selectedCasterOverride) {
        return { ...reg, selectedCasterOverride: snapshotMatch.selectedCasterOverride };
      }
      return reg;
    }
    if (snapshotMatch?.title) {
      return snapshotMatch;
    }
    if (activeMatch?.title) {
      return activeMatch;
    }
    const streamId = extractMatchIdFromUrl(streamUrl);
    if (streamId && apiMetaRegistry.has(streamId)) {
      return apiMetaRegistry.get(streamId);
    }
    const parsedFromUrl = parseInfoFromTextBlock('', pageUrl || streamUrl, '');
    return {
      id: pageId || streamId || '',
      title: composeStandardTitle(parsedFromUrl),
      leagueLogo: '',
      casterList: [],
      streamCasterMap: new Map(),
      isLive: true,
      tabName: 'Đang Diễn Ra',
      url: pageUrl || TARGET_URL,
    };
  };

  const resolveStreamCaster = (chosenMeta, cleanUrl) => {
    const parts = parseTitleParts(chosenMeta.title);
    const matchKey = chosenMeta.id || chosenMeta.url || parts.matchName || cleanUrl;

    if (chosenMeta.selectedCasterOverride && isValidCasterCandidate(chosenMeta.selectedCasterOverride)) {
      const tag = formatSingleBlvTag(chosenMeta.selectedCasterOverride);
      if (!matchAssignedCasters.has(matchKey)) matchAssignedCasters.set(matchKey, new Set());
      matchAssignedCasters.get(matchKey).add(normalizeText(tag));
      return tag;
    }

    if (chosenMeta.streamCasterMap instanceof Map && chosenMeta.streamCasterMap.size > 0) {
      if (chosenMeta.streamCasterMap.has(cleanUrl)) {
        const mapped = chosenMeta.streamCasterMap.get(cleanUrl);
        if (!matchAssignedCasters.has(matchKey)) matchAssignedCasters.set(matchKey, new Set());
        matchAssignedCasters.get(matchKey).add(normalizeText(mapped));
        return mapped;
      }
      const streamId = extractMatchIdFromUrl(cleanUrl);
      if (streamId && chosenMeta.streamCasterMap.has(streamId)) {
        const mapped = chosenMeta.streamCasterMap.get(streamId);
        if (!matchAssignedCasters.has(matchKey)) matchAssignedCasters.set(matchKey, new Set());
        matchAssignedCasters.get(matchKey).add(normalizeText(mapped));
        return mapped;
      }
    }

    const prevIdx = matchStreamCounter.get(matchKey) || 0;
    const nextIdx = prevIdx + 1;
    matchStreamCounter.set(matchKey, nextIdx);

    const casters = Array.isArray(chosenMeta.casterList) ? chosenMeta.casterList : [];
    if (casters.length > 0) {
      if (!matchAssignedCasters.has(matchKey)) matchAssignedCasters.set(matchKey, new Set());
      const usedSet = matchAssignedCasters.get(matchKey);

      if (nextIdx === 1 && parts.caster && isValidCasterCandidate(parts.caster)) {
        usedSet.add(normalizeText(parts.caster));
        return parts.caster;
      }

      const unusedCaster = casters.find((c) => !usedSet.has(normalizeText(c)));
      if (unusedCaster) {
        usedSet.add(normalizeText(unusedCaster));
        return unusedCaster;
      }

      return casters[(nextIdx - 1) % casters.length];
    }

    return parts.caster;
  };

  const recordRealM3u8 = (streamUrl, headers = {}, pageUrl = '', snapshotMatch = null) => {
    if (!isM3u8Url(streamUrl)) return;
    const cleanUrl = streamUrl.trim();
    const chosenMeta = findBestMetaForStream(cleanUrl, pageUrl, snapshotMatch);
    const parts = parseTitleParts(chosenMeta.title);
    const resolvedLogo = sanitizeLogoUrl(chosenMeta.leagueLogo || '');

    if (!isFootballItem(chosenMeta?.rawItem || null, `${chosenMeta.title || ''} ${pageUrl}`)) {
      log('FILTER_SPORT', `Bỏ qua luồng .m3u8 không thuộc bóng đá: [${chosenMeta.title}] ${cleanUrl}`);
      return;
    }

    if (m3u8ByUrl.has(cleanUrl)) {
      const existing = m3u8ByUrl.get(cleanUrl);
      const exParts = parseTitleParts(existing.title);
      const overrideCaster =
        chosenMeta.selectedCasterOverride && isValidCasterCandidate(chosenMeta.selectedCasterOverride)
          ? formatSingleBlvTag(chosenMeta.selectedCasterOverride)
          : '';
      existing.title = composeStandardTitle({
        hourDate: parts.hourDate || exParts.hourDate,
        matchName: parts.matchName || exParts.matchName,
        caster:
          overrideCaster ||
          (exParts.caster && exParts.caster !== 'Chưa rõ BLV' ? exParts.caster : parts.caster),
      });
      existing.leagueLogo = sanitizeLogoUrl(existing.leagueLogo || resolvedLogo);
      existing.matchId = chosenMeta.id || existing.matchId;
      return;
    }

    const perStreamCaster = resolveStreamCaster(chosenMeta, cleanUrl);
    const resolvedTitle = composeStandardTitle({
      hourDate: parts.hourDate,
      matchName: parts.matchName,
      caster: perStreamCaster,
    });

    const freshness = evaluateMatchFreshness({
      item: chosenMeta?.rawItem || null,
      hourDate: parts.hourDate || chosenMeta?.hourDate || '',
      isLive: Boolean(chosenMeta?.isLive),
      contextText: '',
      hasLiveStream: true,
      nowMs: Date.now(),
    });

    if (!freshness.keep) {
      log(
        'FILTER',
        `Bỏ qua luồng .m3u8 của trận đã quá cũ (${freshness.reason}): [${resolvedTitle}] ${cleanUrl}`
      );
      return;
    }

    m3u8ByUrl.set(cleanUrl, {
      matchId: chosenMeta.id || '',
      title: resolvedTitle,
      leagueLogo: resolvedLogo,
      isLive: true,
      tabName: chosenMeta.tabName || 'Đang Diễn Ra',
      matchPageUrl: chosenMeta.url || pageUrl || TARGET_URL,
      url: cleanUrl,
      headers: {
        'user-agent': headers['user-agent'] || deviceConfig.userAgent,
        referer: headers['referer'] || pageUrl || chosenMeta.url || TARGET_URL,
        origin: headers['origin'] || new URL(TARGET_URL).origin,
      },
    });
    log('M3U8', `[${resolvedTitle}] (${resolvedLogo || 'no-logo'}) Bắt được luồng .m3u8 thật: ${cleanUrl}`);
  };

  const attachListeners = (page) => {
    page.setDefaultTimeout(GOTO_TIMEOUT_MS);

    page.on('request', (req) => {
      const url = req.url();
      const type = req.resourceType();
      const headers = req.headers();
      const pageSnapshotUrl = page.url();
      const matchSnapshot = activeMatch ? { ...activeMatch } : null;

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

      recordRealM3u8(url, headers, pageSnapshotUrl, matchSnapshot);
    });

    page.on('response', async (res) => {
      const url = res.url();
      const pageSnapshotUrl = page.url();
      const matchSnapshot = activeMatch ? { ...activeMatch } : null;

      if (apiMap.has(url)) {
        apiMap.get(url).status = res.status();
      }

      const reqHeaders = res.request().headers();
      recordRealM3u8(url, reqHeaders, pageSnapshotUrl, matchSnapshot);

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
              recordRealM3u8(foundUrl, reqHeaders, pageSnapshotUrl, matchSnapshot);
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

  async function fastInteractPlayer(targetPage, baselineStreamCount) {
    for (const pSel of PLAYER_SELECTORS) {
      if (isDeadlineReached()) break;
      if (m3u8ByUrl.size > baselineStreamCount) break;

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
        if (isM3u8Url(fUrl)) {
          recordRealM3u8(fUrl, {}, targetPage.url(), activeMatch ? { ...activeMatch } : null);
        }
      }
    }
  }

  async function switchCasterButtonsIfMultiple(targetPage, currentMatch) {
    const casters = Array.isArray(currentMatch?.casterList) ? currentMatch.casterList : [];
    if (casters.length <= 1 || isDeadlineReached()) return;

    const currentParts = parseTitleParts(currentMatch.title);
    const currentNorm = normalizeText(currentParts.caster);

    for (const casterName of casters.slice(0, 4)) {
      if (isDeadlineReached()) break;
      if (normalizeText(casterName) === currentNorm) continue;

      const btn = targetPage
        .locator('button, a, span, div')
        .filter({
          hasText: new RegExp(
            `^\\s*(?:BLV\\s*[:\\-]?\\s*)?${casterName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
            'i'
          ),
        })
        .first();

      if ((await btn.count().catch(() => 0)) > 0) {
        activeMatch = {
          ...currentMatch,
          selectedCasterOverride: casterName,
        };
        await btn.click({ timeout: 1200, force: true }).catch(() => {});
        await targetPage.waitForTimeout(850);
      }
    }

    if (activeMatch) {
      delete activeMatch.selectedCasterOverride;
    }
  }

  try {
    log('INFO', 'Đang tải đồng thời trang chính và live.json...');
    const liveJsonPromise = fetchLiveJsonFast(context, LIVE_JSON_URL);

    await page
      .goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS })
      .catch(async (err) => {
        log('WARN', `Trang chính tải chậm/timeout: ${err.message} — thử lại với waitUntil="commit"...`);
        await page.goto(TARGET_URL, { waitUntil: 'commit', timeout: GOTO_TIMEOUT_MS }).catch(() => {});
      });
    await page.waitForTimeout(1500);

    await clickFootballCategoryTab(page);

    const domLinksById = new Map();
    const allDomItems = [];

    const mergeDomBatch = (batch) => {
      for (const item of batch) {
        if (!isFootballItem(null, `${item.text || ''} ${item.href || ''}`)) {
          continue;
        }
        allDomItems.push(item);
        if (item.id && !domLinksById.has(item.id)) {
          domLinksById.set(item.id, item);
        }
      }
    };

    mergeDomBatch(await collectDomMatchLinks(page, TARGET_URL, ''));

    for (const tabLabel of ['Đang Diễn Ra', 'Sắp Diễn Ra']) {
      if (isDeadlineReached()) break;
      log('INFO', `Đang quét nhanh tab: "${tabLabel}"...`);
      await clickFootballCategoryTab(page);
      mergeDomBatch(await scrollAndCollectTabMatches(page, TARGET_URL, tabLabel));
    }

    const fetchedLiveJson = await liveJsonPromise;
    if (fetchedLiveJson) {
      liveJsonPayload = fetchedLiveJson;
    }

    const payloadsForMatches = [
      ...(liveJsonPayload ? [liveJsonPayload] : []),
      ...apiPayloads,
    ];

    const runNowMs = Date.now();
    let matchesToVisit = buildAllMatchList(
      payloadsForMatches,
      TARGET_URL,
      domLinksById,
      apiMetaRegistry,
      runNowMs
    );

    const seenUrls = new Set(matchesToVisit.map((m) => m.url).filter(Boolean));
    const seenDomMatchKeys = new Set(
      matchesToVisit.map((m) =>
        m.id
          ? `id:${m.id}`
          : `title:${normalizeText(parseTitleParts(m.title).matchName)}|${m.hourDate || ''}`
      )
    );

    for (let i = 0; i < allDomItems.length; i++) {
      const d = allDomItems[i];
      if (!d.href || seenUrls.has(d.href)) continue;
      if (!isLikelyMatchUrl(d.href, d.text)) continue;

      const apiMatch = d.id ? apiMetaRegistry.get(d.id) : null;
      if (!isFootballItem(apiMatch?.rawItem || null, `${d.text} ${d.href} ${apiMatch?.leagueTitle || ''}`)) {
        continue;
      }

      const parsed = parseInfoFromTextBlock(d.text, d.href, d.caster, d.tabName);
      const apiParts = parseTitleParts(apiMatch?.title || '');
      const mergedHourDate = apiParts.hourDate || parsed.hourDate;
      const mergedMatchName = apiParts.matchName || parsed.matchName;
      const mergedIsLive = apiMatch ? apiMatch.isLive : isLiveMatchItem(null, d.text);

      const domMatchKey = d.id
        ? `id:${d.id}`
        : `title:${normalizeText(mergedMatchName)}|${mergedHourDate}`;
      if (seenDomMatchKeys.has(domMatchKey)) continue;

      const domFreshness = evaluateMatchFreshness({
        item: apiMatch?.rawItem || null,
        hourDate: mergedHourDate,
        isLive: mergedIsLive,
        contextText: `${d.text} ${d.tabName}`,
        hasLiveStream: false,
        nowMs: runNowMs,
      });

      if (!domFreshness.keep) {
        log(
          'FILTER',
          `Bỏ link DOM cũ/kết thúc (${domFreshness.reason}): ${d.text.slice(0, 80)}`
        );
        continue;
      }

      seenUrls.add(d.href);
      seenDomMatchKeys.add(domMatchKey);
      matchesToVisit.push({
        id: d.id || `dom-${i + 1}`,
        hourDate: mergedHourDate,
        title: composeStandardTitle({
          hourDate: mergedHourDate,
          matchName: mergedMatchName,
          caster: apiParts.caster || parsed.caster,
        }),
        leagueLogo: sanitizeLogoUrl(apiMatch?.leagueLogo || d.leagueLogo || ''),
        casterList: apiMatch?.casterList || (parsed.caster ? [parsed.caster] : []),
        streamCasterMap: apiMatch?.streamCasterMap || new Map(),
        url: d.href,
        isLive: mergedIsLive,
        tabName: d.tabName || 'Đang Diễn Ra',
        rawItem: apiMatch?.rawItem || null,
      });
    }

    const finalDedupKeys = new Set();
    matchesToVisit = matchesToVisit
      .filter((m) => {
        if (!m.url || !isLikelyMatchUrl(m.url, m.title)) return false;
        if (!isFootballItem(m.rawItem || null, `${m.title} ${m.url} ${m.leagueTitle || ''}`)) {
          return false;
        }
        const k = m.id
          ? `id:${m.id}`
          : `title:${normalizeText(parseTitleParts(m.title).matchName)}|${m.hourDate || ''}`;
        if (finalDedupKeys.has(k)) return false;
        finalDedupKeys.add(k);
        return true;
      })
      .sort((a, b) => {
        if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
        const aKey = getSortTimestampFromHourDate(a.hourDate || '');
        const bKey = getSortTimestampFromHourDate(b.hourDate || '');
        return aKey - bKey;
      })
      .slice(0, MAX_MATCHES_TO_VISIT);

    for (const m of matchesToVisit) {
      if (m.id && !apiMetaRegistry.has(m.id)) apiMetaRegistry.set(m.id, m);
      if (m.url && !apiMetaRegistry.has(m.url)) apiMetaRegistry.set(m.url, m);
    }

    log('INFO', `Tổng số trận BÓNG ĐÁ ưu tiên sẽ mở để dò thông tin và bắt .m3u8: ${matchesToVisit.length}`);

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
      } catch (err) {
        log('WARN', `Timeout/lỗi khi mở trận "${match.title}" (${GOTO_TIMEOUT_MS}ms): ${err.message}`);
      }

      try {
        await page.waitForTimeout(SETTLE_WAIT_MS);
        const refined = await extractMatchInfoFromOpenPage(
          page,
          activeMatch,
          apiMetaRegistry
        );
        activeMatch.title = refined.title;
        activeMatch.casterList = refined.casterList;
        activeMatch.streamCasterMap = refined.streamCasterMap;
        activeMatch.leagueLogo = refined.leagueLogo;
        if (match.id) apiMetaRegistry.set(match.id, { ...activeMatch });

        await fastInteractPlayer(page, beforeCount);
        await switchCasterButtonsIfMultiple(page, activeMatch);
      } catch (err) {
        log('WARN', `Lỗi tương tác trên trang trận "${match.title}": ${err.message}`);
      }

      const foundNew = m3u8ByUrl.size - beforeCount;
      scannedMatchesLog.push({
        id: match.id,
        title: activeMatch.title,
        leagueLogo: activeMatch.leagueLogo || '',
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

  const m3u8Entries = Array.from(m3u8ByUrl.values()).sort((a, b) => {
    const aParts = parseTitleParts(a.title);
    const bParts = parseTitleParts(b.title);
    const aKey = getSortTimestampFromHourDate(aParts.hourDate || '');
    const bKey = getSortTimestampFromHourDate(bParts.hourDate || '');
    if (aKey !== bKey) return aKey - bKey;
    return String(a.title || '').localeCompare(String(b.title || ''), 'vi');
  });

  const apiEndpoints = Array.from(apiMap.values());
  const iframes = Array.from(iframeSet);

  log('SUMMARY', `Hoàn tất: bắt được ${m3u8Entries.length} luồng .m3u8 BÓNG ĐÁ thật.`);
  for (const st of m3u8Entries) {
    log('M3U8_ITEM', `  - ${st.title} (${st.leagueLogo || 'no-logo'}) -> ${st.url}`);
  }

  const outputDir = path.resolve('output');
  await fs.mkdir(outputDir, { recursive: true });

  const rootM3uPath = path.resolve('matches.m3u');
  const existingM3u = await readExistingM3uIfAny(rootM3uPath);
  const preservedPreviousM3u = m3u8Entries.length === 0 && Boolean(existingM3u);

  const resultPayload = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startTime,
    targetUrl: TARGET_URL,
    liveJsonUrl: LIVE_JSON_URL,
    groupName: GROUP_NAME,
    maxPastHours: MAX_PAST_HOURS,
    filterMode: 'football_only_config_json_timeout_safe_preserve_on_empty',
    preservedPreviousM3u,
    m3u8StreamCount: m3u8Entries.length,
    apiCount: apiEndpoints.length,
    iframeCount: iframes.length,
    scannedMatches: scannedMatchesLog,
    apiEndpoints,
    iframes,
    m3u8Streams: m3u8Entries,
  };

  await fs.writeFile(
    path.join(outputDir, 'result.json'),
    JSON.stringify(resultPayload, null, 2),
    'utf8'
  );

  if (m3u8Entries.length > 0) {
    const m3uContent = buildM3uContent(m3u8Entries, deviceConfig.userAgent);
    await fs.writeFile(path.join(outputDir, 'matches.m3u'), m3uContent, 'utf8');
    await fs.writeFile(rootM3uPath, m3uContent, 'utf8');
    log('INFO', `Đã cập nhật ${m3u8Entries.length} kênh vào output/matches.m3u và matches.m3u.`);
  } else if (preservedPreviousM3u) {
    await fs.writeFile(path.join(outputDir, 'matches.m3u'), existingM3u, 'utf8');
    log(
      'WARN',
      'Lượt chạy này bắt được 0 luồng .m3u8 — giữ nguyên danh sách matches.m3u hiện có trên repo.'
    );
  } else {
    const emptyContent = '#EXTM3U\n';
    await fs.writeFile(path.join(outputDir, 'matches.m3u'), emptyContent, 'utf8');
    await fs.writeFile(rootM3uPath, emptyContent, 'utf8');
    log('WARN', 'Bắt được 0 luồng .m3u8 và chưa có danh sách cũ — ghi #EXTM3U.');
  }
}

main().catch((err) => {
  log('FATAL', err.stack || err.message);
  process.exit(1);
});

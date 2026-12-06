import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const DEFAULT_NON_MATCH_PATH_KEYWORDS = [
  'tin-bong-da', 'livescore', 'nhan-dinh', 'ket-qua', 'lich-thi-dau',
  'bang-xep-hang', 'bxh', 'top-nha-cai', 'rap-phim', 'chat-box',
  'thong-so', 'trang-chu',
];

const DEFAULT_NON_CASTER_WORDS = [
  'live', 'hot', 'hd', 'full hd', 'fhd', 'sd', 'vs', 'ft', 'ht', 'h1', 'h2',
  'soi kèo', 'cược ngay', 'đang diễn ra', 'sắp diễn ra', 'bóng đá', 'trực tiếp',
  'chưa rõ blv', 'chưa rõ giờ', 'trận bóng đá', 'rap phim', 'chat box',
  'thong so', 'bxh', 'lich thi dau', 'ket qua', 'trang chu', 'top nha cai', 'doi thuong',
];

const DEFAULT_FOOTBALL_ALLOW_KEYWORDS = [
  'bong da', 'football', 'soccer', 'v[\\s.-]?league', 'j[\\s.-]?league', 'k[\\s.-]?league',
  'premier league', 'la liga', 'serie a', 'serie b', 'bundesliga', 'ligue 1', 'ligue 2',
  'champions league', 'europa league', 'conference league', 'world cup', 'fifa', 'afc', 'aff',
  'asean cup', 'euro\\s*20\\d{2}', 'copa america', 'nations league', 'fa cup', 'carabao',
  'eredivisie', 'primeira liga', 'super lig', 'saudi pro', 'roshn', 'fc', 'cf', 'sc', 'fk',
  'sk', 'sv', 'vfb', 'vfl', 'tsg', 'rb', 'ac', 'as', 'inter', 'real', 'atletico', 'sporting',
  'benfica', 'porto', 'ajax', 'psv', 'feyenoord', 'celtic', 'rangers', 'dinamo', 'lokomotiv',
  'spartak', 'zenit', 'cska', 'shakhtar', 'united', 'city', 'albion', 'rovers', 'wanderers',
  'hotspur', 'arsenal', 'chelsea', 'liverpool', 'everton', 'newcastle', 'aston villa',
  'west ham', 'brighton', 'brentford', 'fulham', 'bournemouth', 'bayern', 'dortmund',
  'leverkusen', 'frankfurt', 'stuttgart', 'paderborn', 'juventus', 'milan', 'roma', 'napoli',
  'lazio', 'atalanta', 'fiorentina', 'bologna', 'torino', 'psg', 'paris saint germain',
  'marseille', 'lyon', 'monaco', 'lille', 'toulouse', 'nice', 'lens', 'rennes', 'barcelona',
  'sevilla', 'valencia', 'villarreal', 'betis', 'sociedad', 'bilbao', 'girona',
  'kawasaki frontale', 'urawa', 'yokohama', 'kashima', 'gamba', 'cerezo', 'vissel', 'hiroshima',
  'nam dinh', 'ha noi', 'cong an', 'the cong', 'binh duong', 'hoang anh gia lai', 'song lam',
  'hai phong', 'thanh hoa', 'u17', 'u19', 'u20', 'u21', 'u23',
];

const DEFAULT_NON_FOOTBALL_KEYWORDS = [
  'bong ro', 'basketball', 'nba', 'cba', 'nbl', 'kbl', 'wnba', 'euroleague', 'eurocup', 'fiba',
  'trail blazers', 'utah jazz', 'ningbo rockets', 'monkey kings', 'flying tigers', 'jiushi sharks',
  'new zealand breakers', 'melbourne united', 'illawarra hawks', 'sydney kings', 'busan ktf',
  'magicwings', 'mobis phoebus', 'jeonju kcc', 'kcc egis', 'samsung thunders', 'cola turka',
  'khuc con cau', 'hockey', 'nhl', 'khl', 'ahl', 'utah mammoth', 'golden knights',
  'bong bau duc', 'american football', 'ncaa', 'big 12', 'sun belt', 'utes', 'red raiders',
  'dua xe', 'formula 1', 'f1', 'grand prix', 'motogp', 'nascar', 'esports', 'the thao dien tu',
  'dreamleague', 'pgl major', 'swiss round', 'stream a', 'stream b', 'dota', 'cs2',
  'counter-strike', 'valorant', 'league of legends', 'lol', 'pubg', 'vo thuat', 'mma', 'ufc',
  'boxing', 'one friday fights', 'inner circle', 'bong chuyen', 'volleyball',
  'sv.league_logo.png', 'sv.league', 'sv league', 'sv.?league',
  'pfu blue cats', 'blue cats', 'osaka marvelous', 'marvelous',
  'bluteon', 'jtekt', 'greenwings', 'hisamitsu springs', 'toray arrows', 'suntory sunbirds',
  'tauron liga', 'chks chelm', 'soop soopers', 'hungkuk', 'quan vot', 'tennis', 'atp', 'wta',
  'cau long', 'badminton', 'bwf', 'bong ban', 'table tennis', 'nfl', 'bong chay', 'mlb',
  'npb', 'golf', 'pga',
];

const log = (level, msg, extra = null) =>
  extra !== null
    ? console.log(`[${new Date().toISOString()}] [${level}] ${msg}`, extra)
    : console.log(`[${new Date().toISOString()}] [${level}] ${msg}`);

const normText = (s = '') =>
  String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();

async function loadJsonFile(fileName) {
  try {
    const raw = await fs.readFile(path.resolve(fileName), 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function buildWordBoundaryRegex(keywords, fallbackKeywords) {
  const list = (Array.isArray(keywords) && keywords.length > 0 ? keywords : fallbackKeywords)
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  if (list.length === 0) return null;
  return new RegExp(`\\b(?:${list.join('|')})\\b`, 'i');
}

function buildPathRegex(keywords, fallbackKeywords) {
  const list = (Array.isArray(keywords) && keywords.length > 0 ? keywords : fallbackKeywords)
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  return new RegExp(`\\/(?:${list.join('|')})(?:\\/|$|\\?)`, 'i');
}

const CFG = await loadJsonFile('config.json');
const FILTERS = await loadJsonFile('filters.json');

const TARGET_URL = process.env.TARGET_URL || CFG.targetUrl || 'https://giovang.hair';
const LIVE_JSON_URL =
  process.env.LIVE_JSON_URL ||
  CFG.liveJsonUrl ||
  'https://live-api.keonhacaitp.one/storage/livestream/live.json';

const MAX_MATCHES = Number(process.env.MAX_MATCHES || CFG.maxMatches || 80);
const MAX_RUNTIME_MS = Number(process.env.MAX_RUNTIME_MS || CFG.maxRuntimeMs || 300000);
const GOTO_TIMEOUT_MS = Number(process.env.GOTO_TIMEOUT_MS || CFG.gotoTimeoutMs || 15000);
const SETTLE_WAIT_MS = Number(process.env.SETTLE_WAIT_MS || CFG.settleWaitMs || 1800);
const MAX_PAST_HOURS = Number(process.env.MAX_PAST_HOURS || CFG.maxPastHours || 5.5);
const KEEP_UPCOMING_HOURS = Number(
  process.env.KEEP_UPCOMING_HOURS || CFG.keepUpcomingHours || 24
);
const GROUP_NAME = process.env.M3U_GROUP_NAME || CFG.groupName || 'Giờ Vàng TV';
const ONLY_FOOTBALL =
  process.env.ONLY_FOOTBALL !== undefined
    ? !['0', 'false', 'no'].includes(String(process.env.ONLY_FOOTBALL).toLowerCase())
    : CFG.onlyFootball !== undefined
    ? Boolean(CFG.onlyFootball)
    : true;

const PLAYER_SELECTORS = [
  'video',
  'iframe',
  '.jwplayer',
  '.vjs-tech',
  'button[class*="play"]',
  '[class*="play"]',
];

const NON_MATCH_PATH_REGEX = buildPathRegex(
  FILTERS.nonMatchPathKeywords,
  DEFAULT_NON_MATCH_PATH_KEYWORDS
);

const NON_CASTER_WORDS = new Set(
  (Array.isArray(FILTERS.nonCasterWords) && FILTERS.nonCasterWords.length > 0
    ? FILTERS.nonCasterWords
    : DEFAULT_NON_CASTER_WORDS
  ).map((w) => normText(w))
);

const FOOTBALL_ALLOW_REGEX = buildWordBoundaryRegex(
  FILTERS.footballAllowKeywords,
  DEFAULT_FOOTBALL_ALLOW_KEYWORDS
);

const NON_FOOTBALL_REGEX = buildWordBoundaryRegex(
  FILTERS.nonFootballKeywords,
  DEFAULT_NON_FOOTBALL_KEYWORDS
);

const slugify = (s = '') =>
  normText(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const cleanLabel = (s = '') =>
  String(s || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').replace(/,/g, ' -').trim();

const cleanLogo = (u = '') => {
  const s = String(u || '').replace(/\\\//g, '/').replace(/"/g, '&quot;').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  if (/(?:no[-_]?logo|default[-_]?logo|placeholder|blank\.|spacer\.|transparent\.)/i.test(s)) {
    return '';
  }
  return s;
};

const hasValidLeagueLogo = (u = '') => Boolean(cleanLogo(u));

const isM3u8Url = (u = '') => /\.m3u8(\?|$)/i.test(u);
const extractM3u8List = (t = '') =>
  typeof t === 'string'
    ? Array.from(new Set(t.match(/https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?/gi) || []))
    : [];

function isFootballEvent({ item = null, matchName = '', leagueTitle = '', leagueLogo = '', contextText = '' }) {
  if (!ONLY_FOOTBALL) return { ok: true, reason: 'filter_disabled' };

  const rawSport = normText(
    [
      item?.sport,
      item?.sport_name,
      item?.sport_type,
      item?.category,
      item?.category_name,
      item?.type,
      item?.league?.sport,
      item?.league?.category,
    ]
      .filter(Boolean)
      .join(' ')
  );

  if (rawSport) {
    if (/\b(football|soccer|bong da)\b/.test(rawSport) && !/american football/.test(rawSport)) {
      return { ok: true, reason: 'api_sport_football' };
    }
    if (
      /\b(basketball|hockey|tennis|volleyball|esport|esports|mma|boxing|motorsport|f1|baseball|rugby|golf|badminton|bong ro|bong chuyen|quan vot|dua xe|bong bau duc)\b/.test(
        rawSport
      )
    ) {
      return { ok: false, reason: `api_sport_${rawSport}` };
    }
  }

  const textAndLeague = normText(`${leagueTitle} ${matchName} ${contextText}`);
  const logoNorm = normText(leagueLogo);
  const combined = `${textAndLeague} ${logoNorm}`.trim();
  if (!combined) return { ok: true, reason: 'empty_meta_keep' };

  if (NON_FOOTBALL_REGEX && NON_FOOTBALL_REGEX.test(combined)) {
    return { ok: false, reason: 'non_football_keyword' };
  }

  if (FOOTBALL_ALLOW_REGEX && FOOTBALL_ALLOW_REGEX.test(combined)) {
    return { ok: true, reason: 'football_matched' };
  }

  if (logoNorm && NON_FOOTBALL_REGEX && NON_FOOTBALL_REGEX.test(logoNorm)) {
    return { ok: false, reason: 'non_football_logo' };
  }

  return { ok: true, reason: logoNorm ? 'neutral_with_logo_keep' : 'neutral_no_logo_keep' };
}

function isLikelyMatchUrl(rawUrl = '', cardText = '') {
  const s = String(rawUrl || '').trim();
  if (!s || NON_MATCH_PATH_REGEX.test(s)) return false;
  try {
    const u = new URL(s);
    if (NON_MATCH_PATH_REGEX.test(u.pathname)) return false;
    const p = u.pathname.replace(/\/+$/, '');
    if (!p || p === '/') return false;
    return (
      /truc-tiep|match|stream|fixture|event/i.test(p) ||
      /[-/]\d{5,}$/.test(p) ||
      /[-/][a-f0-9]{12,}$/i.test(p) ||
      (/\bvs\b/i.test(cardText) && p.split('/').filter(Boolean).length >= 1)
    );
  } catch {
    return false;
  }
}

function isValidCaster(name = '') {
  const c = cleanLabel(name);
  if (!c || c.length < 2 || c.length > 48) return false;
  if (NON_CASTER_WORDS.has(normText(c))) return false;
  return !/^\d+([:/-]\d+)*$/.test(c) && !/^[a-f0-9]{16,}$/i.test(c) && !/\bvs\b/i.test(c);
}

function cleanTeam(raw = '') {
  return cleanLabel(raw)
    .replace(/\b[a-f0-9]{12,}\b/gi, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/\?/g, ' ')
    .replace(/\b(soi kèo|cược ngay|live|hot|đang diễn ra|sắp diễn ra|trực tiếp)\b/gi, ' ')
    .replace(/[-–—|]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMatchName(raw = '') {
  const m = cleanLabel(raw);
  if (!m) return '';
  const parts = m.split(/\s+vs\s+/i);
  if (parts.length >= 2) {
    const t1 = cleanTeam(parts[0]);
    const t2 = cleanTeam(parts.slice(1).join(' vs '));
    if (t1 && t2) return normText(t1) === normText(t2) ? t1 : `${t1} vs ${t2}`;
    return t1 || t2;
  }
  return cleanTeam(m);
}

function formatBlv(raw = '') {
  const s = cleanLabel(raw)
    .replace(/^(?:fan\s+[^:]+:|trung\s+lập\s*:)/i, '')
    .replace(/^blv[-_\s]*/i, '')
    .replace(/\+/g, ' + ')
    .replace(/[-_]+/g, ' ')
    .trim();
  return s ? s.replace(/\b\w/g, (c) => c.toUpperCase()) : '';
}

function formatHourDate(rawDate = '', rawTime = '', rawDayMonth = '') {
  const dm = String(rawDayMonth || rawDate || '')
    .replace(/\\\//g, '/')
    .match(/(\d{1,2})[-/](\d{1,2})/);
  const tm = String(rawTime || '').match(/(\d{1,2}:\d{2})/);
  const datePart = dm ? `${dm[1].padStart(2, '0')}/${dm[2].padStart(2, '0')}` : '';
  const timePart = tm ? tm[1].padStart(5, '0') : '';
  return timePart && datePart ? `${timePart} ${datePart}` : timePart || datePart || '';
}

function hourDateFromTs(tsVal) {
  let num = Number(tsVal);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num < 1e12) num *= 1000;
  const d = new Date(num + 7 * 3600 * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} ${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}`;
}

function parseHourDateToVnMs(hourDate = '', nowMs = Date.now()) {
  const s = String(hourDate || '').trim();
  if (!s) return null;
  const vnNow = new Date(nowMs + 7 * 3600 * 1000);
  const y = vnNow.getUTCFullYear();
  const m = vnNow.getUTCMonth() + 1;
  const d = vnNow.getUTCDate();

  const full = s.match(/(\d{1,2}):(\d{2})\s+(\d{1,2})\/(\d{1,2})/);
  if (full) {
    const [, hh, mi, dd, mo] = full.map(Number);
    if (hh > 23 || mi > 59 || dd < 1 || dd > 31 || mo < 1 || mo > 12) return null;
    let year = y;
    if (m === 12 && mo === 1) year = y + 1;
    else if (m === 1 && mo === 12) year = y - 1;
    return Date.UTC(year, mo - 1, dd, hh - 7, mi, 0, 0);
  }

  const timeOnly = s.match(/^(\d{1,2}):(\d{2})$/);
  if (timeOnly) {
    const [, hh, mi] = timeOnly.map(Number);
    if (hh > 23 || mi > 59) return null;
    const cand = Date.UTC(y, m - 1, d, hh - 7, mi, 0, 0);
    const diffH = (nowMs - cand) / 3600000;
    if (diffH > 16) return cand + 86400000;
    if (diffH < -16) return cand - 86400000;
    return cand;
  }
  return null;
}

const isFinishedItem = (item, ctx = '') => {
  const st = String(item?.status_code || item?.status || item?.state || item?.match_status || '').toUpperCase();
  if (
    item?.is_finished === true ||
    item?.finished === true ||
    item?.ended === true ||
    ['FINISHED', 'ENDED', 'FT', 'FULL_TIME', 'CLOSED', 'CANCELLED', 'CANCELED', 'EXPIRED'].includes(st)
  ) {
    return true;
  }
  return /\b(het gio|da ket thuc|ket thuc|full time)\b/.test(normText(ctx));
};

const isLiveItem = (item, ctx = '') => {
  if (isFinishedItem(item, ctx)) return false;
  const st = String(item?.status_code || item?.status || item?.state || '').toUpperCase();
  if (
    item?.is_live === true ||
    item?.live === true ||
    item?.is_online === true ||
    ['LIVE', 'ONGOING', 'IN_PLAY', 'INPLAY', 'ONLINE'].includes(st)
  ) {
    return true;
  }
  const n = normText(ctx);
  return /\b(dang dien ra|truc tiep|live)\b/.test(n) && !/sap dien ra/.test(n);
};

function evaluateFreshness({ item = null, hourDate = '', isLive = false, contextText = '', hasLiveStream = false, nowMs = Date.now() }) {
  if (isFinishedItem(item, contextText) && !hasLiveStream) {
    return { keep: false, reason: 'ended_status_on_web' };
  }
  const startMs = parseHourDateToVnMs(hourDate, nowMs);
  if (startMs !== null) {
    const elapsedH = (nowMs - startMs) / 3600000;
    const pastLimit = hasLiveStream || isLive ? MAX_PAST_HOURS + 2 : MAX_PAST_HOURS;
    if (elapsedH > pastLimit) return { keep: false, reason: `stale_past_${elapsedH.toFixed(1)}h` };
    if (!isLive && !hasLiveStream && elapsedH < -KEEP_UPCOMING_HOURS) {
      return { keep: false, reason: `too_far_future_${Math.abs(elapsedH).toFixed(1)}h` };
    }
  }
  return { keep: true, reason: 'ok' };
}

const composeTitle = ({ hourDate = '', matchName = '', caster = '' }) =>
  `[${cleanLabel(hourDate) || 'Chưa rõ giờ'}] ${cleanMatchName(matchName) || 'Trận bóng đá'} [ ${
    isValidCaster(caster) ? cleanLabel(caster) : 'Chưa rõ BLV'
  } ]`;

function parseTitle(title = '') {
  const m = String(title || '').match(/^\[([^\]]+)\]\s*(.+?)\s*\[\s*([^\]]+)\s*\]$/);
  if (!m) return { hourDate: '', matchName: '', caster: '' };
  return {
    hourDate: m[1] === 'Chưa rõ giờ' ? '' : m[1].trim(),
    matchName: m[2] === 'Trận bóng đá' ? '' : cleanMatchName(m[2]),
    caster: m[3] === 'Chưa rõ BLV' ? '' : m[3].trim(),
  };
}

function getSortKey(hourDate = '') {
  const full = String(hourDate || '').match(/(\d{1,2}):(\d{2})\s+(\d{1,2})\/(\d{1,2})/);
  if (full) return Number(full[4]) * 1e6 + Number(full[3]) * 1e4 + Number(full[1]) * 100 + Number(full[2]);
  const dOnly = String(hourDate || '').match(/(\d{1,2})\/(\d{1,2})/);
  if (dOnly) return Number(dOnly[2]) * 1e6 + Number(dOnly[1]) * 1e4 + 2359;
  const tOnly = String(hourDate || '').match(/^(\d{1,2}):(\d{2})$/);
  if (tOnly) return 99990000 + Number(tOnly[1]) * 100 + Number(tOnly[2]);
  return Number.MAX_SAFE_INTEGER;
}

function extractMatchArray(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  for (const k of ['response', 'data', 'matches', 'list', 'upcoming']) {
    if (Array.isArray(payload[k])) return payload[k];
    if (payload[k] && typeof payload[k] === 'object') {
      for (const sub of ['response', 'matches', 'upcoming', 'list']) {
        if (Array.isArray(payload[k][sub])) return payload[k][sub];
      }
    }
  }
  return [];
}

function extractCasters(item) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const f = formatBlv(v);
    if (!f || !isValidCaster(f)) return;
    const key = normText(f);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(f);
    }
  };
  if (Array.isArray(item?.blv)) {
    for (const b of item.blv) push(typeof b === 'string' ? b : b?.name || b?.nickname || b?.title || '');
  }
  for (const c of [
    item?.caster,
    item?.blv,
    item?.commentator,
    item?.caster_name,
    item?.streamer,
  ]) {
    push(typeof c === 'string' ? c : c?.name || c?.nickname || c?.title || '');
  }
  return out;
}

function extractStreamCasterMap(item) {
  const map = new Map();
  if (!item || typeof item !== 'object') return map;
  for (const arr of [item.blv, item.streams, item.links, item.channels]) {
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue;
      const blv = formatBlv(
        entry?.blv?.name ||
          entry?.blv?.nickname ||
          (typeof entry?.blv === 'string' ? entry.blv : '') ||
          entry?.caster?.name ||
          entry?.caster_name ||
          entry?.name ||
          entry?.title ||
          ''
      );
      if (!blv || !isValidCaster(blv)) continue;
      for (const c of [entry.url, entry.m3u8, entry.stream, entry.stream_url, entry.link, entry.hls, entry.id]) {
        if (typeof c === 'string' && c.trim()) map.set(c.trim(), blv);
        else if (typeof c === 'number') map.set(String(c), blv);
      }
    }
  }
  return map;
}

function buildMetaFromApiItem(item, baseUrl) {
  const origin = new URL(baseUrl).origin;
  const id = String(item?.id || item?.match_id || '').trim();
  const fi = String(item?.fi || '').trim();
  const hourDate =
    formatHourDate(
      item?.date || item?.match_date || item?.start_date || '',
      item?.time || item?.match_time || item?.start_time || '',
      item?.day_month || ''
    ) ||
    hourDateFromTs(
      item?.time_start || item?.timestamp || item?.start_timestamp || item?.kickoff || item?.start_at
    );

  const home = cleanTeam(item?.teams?.home?.name || item?.home_name || item?.homeTeam || item?.home?.name || '');
  const away = cleanTeam(item?.teams?.away?.name || item?.away_name || item?.awayTeam || item?.away?.name || '');
  const leagueTitle = cleanLabel(item?.league?.title || item?.league?.name || item?.league_name || '');
  const leagueLogo = cleanLogo(
    item?.league?.icon || item?.league?.logo || item?.league_icon || item?.league_logo || ''
  );

  let matchName = '';
  if (home && away) {
    matchName =
      normText(home) === normText(away)
        ? leagueTitle && normText(leagueTitle) !== normText(home)
          ? `${home} - ${leagueTitle}`
          : home
        : `${home} vs ${away}`;
  } else {
    matchName = home || away || cleanLabel(item?.title || item?.match_title || item?.name || leagueTitle || '');
  }

  const casterList = extractCasters(item);
  const streamCasterMap = extractStreamCasterMap(item);
  const caster = casterList[0] || '';
  const homeSlug = item?.teams?.home?.slug || slugify(home);
  const awaySlug = item?.teams?.away?.slug || slugify(away);
  const dm = hourDate.match(/(\d{2})\/(\d{2})/);
  const dmSlug = dm ? `${dm[1]}-${dm[2]}` : '';

  let constructedUrl = '';
  if (homeSlug && awaySlug && dmSlug && id) {
    constructedUrl = `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${dmSlug}-${id}`;
  } else if (homeSlug && awaySlug && id) {
    constructedUrl = `${origin}/truc-tiep-${homeSlug}-vs-${awaySlug}-${id}`;
  }

  return {
    id,
    fi,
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
    isLive: isLiveItem(item),
    rawItem: item,
    title: composeTitle({ hourDate, matchName, caster }),
  };
}

function parseTextBlock(rawText = '', fallbackUrl = '', domCaster = '', tabName = '') {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  const tm = text.match(/\b(\d{1,2}:\d{2})\b/);
  const dm = text.match(/\b(\d{1,2}[/-]\d{1,2})\b/);
  let hourDate = '';
  if (tm && dm) {
    const [dd, mo] = dm[1].replace('-', '/').split('/');
    hourDate = `${tm[1].padStart(5, '0')} ${dd.padStart(2, '0')}/${mo.padStart(2, '0')}`;
  } else if (tm) hourDate = tm[1].padStart(5, '0');
  else if (dm) {
    const [dd, mo] = dm[1].replace('-', '/').split('/');
    hourDate = `${dd.padStart(2, '0')}/${mo.padStart(2, '0')}`;
  }

  if (!hourDate && fallbackUrl) {
    const uDate = fallbackUrl.match(/[-/](\d{2})-(\d{2})(?:[-/]|$)/);
    if (uDate) hourDate = `${uDate[1]}/${uDate[2]}`;
  }

  let caster = isValidCaster(domCaster) ? formatBlv(domCaster) : '';
  if (!caster && text) {
    const bm = text.match(/(?:BLV|Caster|Bình luận viên)\s*[:\-]?\s*([A-Za-zÀ-ỹ0-9_.\s+/]{2,32})/i);
    if (bm && isValidCaster(bm[1])) caster = formatBlv(bm[1]);
  }

  let matchName = '';
  const vm = text.match(
    /([A-Za-zÀ-ỹ0-9.\s'-]{2,35}?)\s+vs\s+([A-Za-zÀ-ỹ0-9.\s'-]{2,35}?)(?=\s+(?:BLV|Caster|LIVE|Sắp Diễn Ra|\d{1,2}:\d{2}|\d{1,2}\/\d{1,2}|$))/i
  );
  if (vm) {
    const t1 = cleanTeam(vm[1]);
    const t2 = cleanTeam(vm[2]);
    if (t1 && t2) matchName = normText(t1) === normText(t2) ? t1 : `${t1} vs ${t2}`;
  }

  if (!matchName && fallbackUrl) {
    const sm = fallbackUrl.match(
      /truc-tiep-([a-z0-9-]+)-vs-([a-z0-9-]+?)(?:-\d{2}-\d{2}(?:-[a-f0-9]+|-\d+)|-[a-f0-9]{6,}|-\d+)?$/i
    );
    if (sm) {
      const cap = (x) => cleanTeam(x.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
      const s1 = cap(sm[1]);
      const s2 = cap(sm[2]);
      if (s1 && s2) matchName = normText(s1) === normText(s2) ? s1 : `${s1} vs ${s2}`;
    }
  }

  return { hourDate, matchName, caster, isUpcoming: normText(tabName).includes('sap dien ra') };
}

const isLikelyApi = (url = '', resType = '') => {
  if (!['fetch', 'xhr'].includes(resType)) return false;
  const l = url.toLowerCase();
  if (isM3u8Url(l) || l.includes('.ts')) return false;
  return ['/api', 'live.json', 'match', 'live', 'upcoming', 'schedule', 'stream', 'fixture', 'event'].some(
    (k) => l.includes(k)
  );
};

function extractMatchId(u = '') {
  const hex = String(u || '').match(/[-/]([a-f0-9]{24})(?:[/?#]|$)/i);
  if (hex) return hex[1];
  const al = String(u || '').match(/[-/]([a-z0-9]{10,24})(?:[/?#]|$)/i);
  if (al && !/^\d{2}-\d{2}$/.test(al[1])) return al[1];
  const num = String(u || '').match(/[-/](\d{5,})(?:[/?#]|$)/);
  return num ? num[1] : '';
}

function resolveMatchUrl(apiMeta, item, baseUrl, domLinksById) {
  const origin = new URL(baseUrl).origin;
  const raw = item?.url || item?.match_url || item?.link || item?.web_url || item?.stream_url || '';
  if (typeof raw === 'string' && raw.trim() && !isM3u8Url(raw)) {
    const resolved = raw.trim().startsWith('http')
      ? raw.trim()
      : `${origin}${raw.trim().startsWith('/') ? '' : '/'}${raw.trim()}`;
    if (isLikelyMatchUrl(resolved, apiMeta.matchName)) return resolved;
  }
  if (apiMeta.id && domLinksById.has(apiMeta.id)) return domLinksById.get(apiMeta.id).href;
  if (apiMeta.fi && domLinksById.has(apiMeta.fi)) return domLinksById.get(apiMeta.fi).href;
  if (apiMeta.homeSlug && apiMeta.awaySlug) {
    for (const [, c] of domLinksById.entries()) {
      const low = c.href.toLowerCase();
      if (low.includes(apiMeta.homeSlug) && low.includes(apiMeta.awaySlug)) return c.href;
    }
  }
  return apiMeta.constructedUrl || '';
}

function buildMatchesFromPayloads(payloads, baseUrl, domLinksById, registry, nowMs) {
  const items = (Array.isArray(payloads) ? payloads : [payloads]).flatMap(extractMatchArray);
  const matches = [];
  const seen = new Set();
  let filtered = 0;

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const meta = buildMetaFromApiItem(item, baseUrl);
    const id = meta.id || `api-${idx + 1}`;
    const dom = (meta.id && domLinksById.get(meta.id)) || (meta.fi && domLinksById.get(meta.fi)) || null;
    const domParsed = dom ? parseTextBlock(dom.text, dom.href, dom.caster, dom.tabName) : null;

    const hourDate = meta.hourDate || domParsed?.hourDate || '';
    const matchName = meta.matchName || domParsed?.matchName || '';
    const caster = domParsed?.caster || meta.caster || '';
    const leagueLogo = cleanLogo(meta.leagueLogo || dom?.leagueLogo || '');
    const isLive = meta.isLive || (dom ? isLiveItem(item, dom.text) : false);

    if (!hasValidLeagueLogo(leagueLogo)) {
      filtered++;
      log('FILTER_LOGO', `Bỏ trận không có logo giải: [${hourDate || 'Chưa rõ giờ'}] ${matchName || id}`);
      continue;
    }

    const sportCheck = isFootballEvent({
      item,
      matchName,
      leagueTitle: meta.leagueTitle,
      leagueLogo,
      contextText: `${dom?.text || ''} ${dom?.tabName || ''}`,
    });
    if (!sportCheck.ok) {
      filtered++;
      log('FILTER_SPORT', `Loại môn khác (${sportCheck.reason}): [${hourDate || 'Chưa rõ giờ'}] ${matchName || id}`);
      continue;
    }

    const fresh = evaluateFreshness({
      item,
      hourDate,
      isLive,
      contextText: `${dom?.text || ''} ${dom?.tabName || ''}`,
      nowMs,
    });
    if (!fresh.keep) {
      filtered++;
      log('FILTER', `Bỏ trận cũ/không hoạt động (${fresh.reason}): [${hourDate || 'Chưa rõ giờ'}] ${matchName || id}`);
      continue;
    }

    const url = resolveMatchUrl(meta, item, baseUrl, domLinksById);
    const rec = {
      id,
      fi: meta.fi,
      hourDate,
      matchName,
      leagueTitle: meta.leagueTitle || '',
      leagueLogo,
      casterList: meta.casterList,
      streamCasterMap: meta.streamCasterMap,
      title: composeTitle({ hourDate, matchName, caster }),
      isLive,
      tabName: dom?.tabName || (isLive ? 'Đang Diễn Ra' : 'Sắp Diễn Ra'),
      url,
      rawItem: item,
    };

    for (const k of [meta.id, meta.fi, url].filter(Boolean)) registry.set(k, rec);
    const dedupKey = meta.id ? `id:${meta.id}` : `meta:${normText(matchName)}|${hourDate}|${url}`;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      matches.push(rec);
    }
  }

  if (filtered > 0) log('INFO', `Đã lọc bỏ ${filtered} trận không có logo giải, ngoài bóng đá hoặc quá giờ/đã kết thúc.`);
  return matches;
}

function buildM3u(entries, fallbackUa) {
  const sorted = [...entries].sort((a, b) => {
    const kA = getSortKey(parseTitle(a.title).hourDate || a.hourDate || '');
    const kB = getSortKey(parseTitle(b.title).hourDate || b.hourDate || '');
    return kA !== kB ? kA - kB : String(a.title || '').localeCompare(String(b.title || ''), 'vi');
  });

  const lines = ['#EXTM3U'];
  for (const it of sorted) {
    const title = cleanLabel(it.title || '[Chưa rõ giờ] Trận bóng đá [ Chưa rõ BLV ]');
    const logo = cleanLogo(it.leagueLogo || '');
    const ua = it.headers?.['user-agent'] || fallbackUa;
    lines.push(`#EXTINF:-1${logo ? ` tvg-logo="${logo}"` : ''} group-title="${GROUP_NAME}",${title}`);
    if (ua) lines.push(`#EXTVLCOPT:http-user-agent=${ua}`);
    if (it.headers?.referer) lines.push(`#EXTVLCOPT:http-referrer=${it.headers.referer}`);
    if (it.headers?.origin) lines.push(`#EXTHTTP:{"origin":"${it.headers.origin}"}`);
    lines.push(it.url);
  }
  return `${lines.join('\n')}\n`;
}

async function fetchLiveJson(context, url, baseUrl) {
  try {
    const res = await context.request.get(url, { timeout: 8000 });
    if (res.ok()) {
      const json = await res.json();
      if (extractMatchArray(json).length > 0) {
        log('INFO', `Lấy dữ liệu nhanh từ LIVE_JSON_URL: ${url}`);
        return json;
      }
    }
  } catch (err) {
    log('WARN', `context.request lỗi live.json: ${err.message}`);
  }
  try {
    const resp = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: baseUrl } });
    if (resp.ok) {
      const json = await resp.json();
      if (extractMatchArray(json).length > 0) {
        log('INFO', `Lấy dữ liệu từ LIVE_JSON_URL qua fetch: ${url}`);
        return json;
      }
    }
  } catch (err) {
    log('WARN', `fetch lỗi live.json: ${err.message}`);
  }
  return null;
}

async function collectDomLinks(targetPage, baseUrl, tabName = '') {
  const origin = new URL(baseUrl).origin;
  return targetPage.evaluate(
    ({ originStr, tabLabel, nonMatchPattern }) => {
      const badRegex = new RegExp(nonMatchPattern, 'i');
      const out = [];
      const seen = new Set();

      for (const a of document.querySelectorAll('a[href]')) {
        const raw = (a.getAttribute('href') || '').trim();
        if (!raw || raw.startsWith('#') || raw.startsWith('javascript:') || /\.m3u8(\?|$)/i.test(raw) || badRegex.test(raw)) {
          continue;
        }
        let fullUrl = '';
        try {
          fullUrl = new URL(raw, originStr).href;
        } catch {
          continue;
        }
        const u = new URL(fullUrl);
        const p = u.pathname.replace(/\/+$/, '');
        if (u.origin !== originStr || badRegex.test(u.pathname) || !p || p === '/') continue;

        const card = a.closest('[class*="match"], [class*="card"], [class*="item"], li, tr, article') || a;
        const cardText = (card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim();
        const linkText = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
        const text = cardText.length >= linkText.length ? cardText : linkText;

        if (!(/truc-tiep|match|stream|fixture|event/i.test(p) || /[-/]\d{5,}$/.test(p) || /[-/][a-f0-9]{12,}$/i.test(p) || /\bvs\b/i.test(text))) {
          continue;
        }

        let leagueLogo = '';
        for (const img of card.querySelectorAll('img[src]')) {
          const src = (img.getAttribute('src') || '').trim();
          if (src && /league|giai|cup/i.test(src)) {
            leagueLogo = src;
            break;
          }
        }

        let caster = '';
        for (const el of card.querySelectorAll('[class*="blv"], [class*="caster"], [class*="commentator"], span, small, em, b, strong, button')) {
          const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!t || t.length < 2 || t.length > 24) continue;
          const m = t.match(/^(?:BLV|Caster)\s*[:\-]?\s*(.+)$/i);
          if (m?.[1]) {
            caster = m[1].trim();
            break;
          }
          if (/^[A-ZÀ-Ỹ][a-zà-ỹA-ZÀ-ỹ0-9_.\s]{1,18}$/.test(t) && !/\bvs\b/i.test(t)) {
            if (!['live', 'hot', 'hd', 'full hd', 'soi kèo', 'cược ngay', 'đang diễn ra', 'sắp diễn ra'].includes(t.toLowerCase())) {
              caster = t;
            }
          }
        }

        const id =
          fullUrl.match(/[-/]([a-f0-9]{24})(?:[/?#]|$)/i)?.[1] ||
          fullUrl.match(/[-/]([a-z0-9]{10,24})(?:[/?#]|$)/i)?.[1] ||
          fullUrl.match(/[-/](\d{5,})(?:[/?#]|$)/)?.[1] ||
          '';

        if (!seen.has(fullUrl)) {
          seen.add(fullUrl);
          out.push({
            id,
            href: fullUrl,
            text,
            caster,
            leagueLogo,
            tabName: tabLabel || (/sắp diễn ra|upcoming/i.test(cardText) ? 'Sắp Diễn Ra' : 'Đang Diễn Ra'),
          });
        }
      }
      return out;
    },
    { originStr: origin, tabLabel: tabName, nonMatchPattern: NON_MATCH_PATH_REGEX.source }
  );
}

async function scanTab(targetPage, baseUrl, tabLabel) {
  const tabLoc = targetPage.locator('button, a, div, span').filter({ hasText: new RegExp(tabLabel, 'i') }).first();
  if ((await tabLoc.count().catch(() => 0)) > 0) {
    await tabLoc.click({ timeout: 1800, force: true }).catch(() => {});
    await targetPage.waitForTimeout(700);
  }
  const list = [];
  for (let step = 0; step < 2; step++) {
    if (step > 0) {
      await targetPage.evaluate(() => window.scrollBy(0, 1200)).catch(() => {});
      await targetPage.waitForTimeout(450);
    }
    list.push(...(await collectDomLinks(targetPage, baseUrl, tabLabel)));
  }
  return list;
}

async function detectActiveCaster(targetPage) {
  return targetPage
    .evaluate(() => {
      const activeSels = [
        'button[class*="active"]', 'a[class*="active"]', '[class*="blv"][class*="active"]',
        '[class*="caster"][class*="active"]', '[aria-selected="true"]', '[aria-pressed="true"]',
        'button[class*="bg-blue"], button[class*="primary"], span[class*="active"]',
      ];
      for (const sel of activeSels) {
        for (const el of document.querySelectorAll(sel)) {
          const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt && txt.length >= 2 && txt.length <= 24 && !/\bvs\b/i.test(txt)) return txt;
        }
      }
      for (const el of document.querySelectorAll('[class*="blv"], [class*="caster"], [class*="commentator"], [data-blv], [data-caster]')) {
        const txt = (el.innerText || el.textContent || el.getAttribute('data-blv') || el.getAttribute('data-caster') || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (txt && txt.length >= 2 && txt.length <= 28) {
          const cand = (txt.match(/^(?:BLV|Caster)\s*[:\-]?\s*(.+)$/i)?.[1] || txt).trim();
          if (cand && !/\bvs\b/i.test(cand)) return cand;
        }
      }
      return '';
    })
    .catch(() => '');
}

async function refineMatchFromPage(targetPage, fallbackMatch, registry) {
  const curUrl = targetPage.url();
  const id = extractMatchId(curUrl) || fallbackMatch?.id || '';
  const apiMatch = (id && registry.get(id)) || registry.get(curUrl) || (fallbackMatch?.url && registry.get(fallbackMatch.url)) || null;
  const activeDomCaster = await detectActiveCaster(targetPage);

  const snap = await targetPage
    .evaluate(() => {
      const title = document.title || '';
      const h1 = (document.querySelector('h1')?.innerText || '').replace(/\s+/g, ' ').trim();
      const timeEls = Array.from(document.querySelectorAll('time, [class*="time"], [class*="date"], [class*="schedule"]'))
        .map((e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .slice(0, 8)
        .join(' | ');
      const bodySample = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1400);
      let domLeagueLogo = '';
      for (const img of document.querySelectorAll('img[src]')) {
        const src = (img.getAttribute('src') || '').trim();
        if (src && /league|giai|cup/i.test(src)) {
          domLeagueLogo = src;
          break;
        }
      }
      return { title, h1, timeEls, bodySample, domLeagueLogo };
    })
    .catch(() => ({ title: '', h1: '', timeEls: '', bodySample: '', domLeagueLogo: '' }));

  const parsed = parseTextBlock(
    `${snap.timeEls} | ${snap.h1} | ${snap.title} | ${snap.bodySample}`,
    fallbackMatch?.url || curUrl,
    activeDomCaster,
    fallbackMatch?.tabName || ''
  );
  const apiParts = parseTitle(apiMatch?.title || '');
  const curParts = parseTitle(fallbackMatch?.title || '');
  const casterList = apiMatch?.casterList?.length ? apiMatch.casterList : fallbackMatch?.casterList || [];
  const caster =
    (isValidCaster(activeDomCaster) ? formatBlv(activeDomCaster) : '') ||
    casterList[0] ||
    apiParts.caster ||
    curParts.caster ||
    parsed.caster;

  return {
    title: composeTitle({
      hourDate: apiParts.hourDate || curParts.hourDate || parsed.hourDate,
      matchName: apiParts.matchName || curParts.matchName || parsed.matchName || cleanMatchName(snap.h1),
      caster,
    }),
    casterList,
    streamCasterMap: apiMatch?.streamCasterMap || fallbackMatch?.streamCasterMap || new Map(),
    leagueLogo: cleanLogo(apiMatch?.leagueLogo || fallbackMatch?.leagueLogo || snap.domLeagueLogo || ''),
    pageContext: `${snap.h1} ${snap.title}`,
  };
}

async function main() {
  const startTime = Date.now();
  const timeUp = () => Date.now() - startTime >= MAX_RUNTIME_MS;

  log(
    'INFO',
    `Khởi chạy bot (group="${GROUP_NAME}", onlyFootball=${ONLY_FOOTBALL}, requireLeagueLogo=true, lọc quá giờ ${MAX_PAST_HOURS}h) -> ${TARGET_URL}`
  );

  const device = devices['iPhone 14'] || {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  };

  const apiMap = new Map();
  const apiPayloads = [];
  const registry = new Map();
  const m3u8ByUrl = new Map();
  const streamCountByMatch = new Map();
  const castersByMatch = new Map();
  const iframeSet = new Set();
  const scannedLog = [];
  let activeMatch = null;
  let liveJson = null;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ...device, ignoreHTTPSErrors: true });

  await context.route('**/*', (route) =>
    ['image', 'font', 'media'].includes(route.request().resourceType())
      ? route.abort().catch(() => {})
      : route.continue().catch(() => {})
  );

  const findMeta = (streamUrl, pageUrl, snapMatch) => {
    const pId = extractMatchId(pageUrl);
    if (pId && registry.has(pId)) {
      const r = registry.get(pId);
      return snapMatch?.id === r.id && snapMatch?.selectedCasterOverride
        ? { ...r, selectedCasterOverride: snapMatch.selectedCasterOverride }
        : r;
    }
    if (pageUrl && registry.has(pageUrl)) {
      const r = registry.get(pageUrl);
      return snapMatch?.url === r.url && snapMatch?.selectedCasterOverride
        ? { ...r, selectedCasterOverride: snapMatch.selectedCasterOverride }
        : r;
    }
    if (snapMatch?.title) return snapMatch;
    if (activeMatch?.title) return activeMatch;
    const sId = extractMatchId(streamUrl);
    if (sId && registry.has(sId)) return registry.get(sId);
    return {
      id: pId || sId || '',
      title: composeTitle(parseTextBlock('', pageUrl || streamUrl, '')),
      leagueLogo: '',
      casterList: [],
      streamCasterMap: new Map(),
      isLive: true,
      tabName: 'Đang Diễn Ra',
      url: pageUrl || TARGET_URL,
    };
  };

  const pickCasterForStream = (meta, cleanUrl) => {
    const parts = parseTitle(meta.title);
    const key = meta.id || meta.url || parts.matchName || cleanUrl;
    const markUsed = (tag) => {
      if (!castersByMatch.has(key)) castersByMatch.set(key, new Set());
      castersByMatch.get(key).add(normText(tag));
      return tag;
    };

    if (meta.selectedCasterOverride && isValidCaster(meta.selectedCasterOverride)) {
      return markUsed(formatBlv(meta.selectedCasterOverride));
    }
    if (meta.streamCasterMap instanceof Map && meta.streamCasterMap.size > 0) {
      const mapped = meta.streamCasterMap.get(cleanUrl) || meta.streamCasterMap.get(extractMatchId(cleanUrl));
      if (mapped) return markUsed(mapped);
    }

    const idx = (streamCountByMatch.get(key) || 0) + 1;
    streamCountByMatch.set(key, idx);
    const list = Array.isArray(meta.casterList) ? meta.casterList : [];
    if (list.length > 0) {
      const used = castersByMatch.get(key) || new Set();
      if (idx === 1 && parts.caster && isValidCaster(parts.caster)) return markUsed(parts.caster);
      const next = list.find((c) => !used.has(normText(c)));
      return markUsed(next || list[(idx - 1) % list.length]);
    }
    return parts.caster;
  };

  const recordM3u8 = (rawUrl, headers = {}, pageUrl = '', snapMatch = null) => {
    if (!isM3u8Url(rawUrl)) return;
    const cleanUrl = rawUrl.trim();
    const meta = findMeta(cleanUrl, pageUrl, snapMatch);
    const parts = parseTitle(meta.title);
    const logo = cleanLogo(meta.leagueLogo || '');

    if (!hasValidLeagueLogo(logo)) return;

    const sportCheck = isFootballEvent({
      item: meta?.rawItem || null,
      matchName: parts.matchName || meta?.matchName || '',
      leagueTitle: meta?.leagueTitle || '',
      leagueLogo: logo,
      contextText: `${meta?.pageContext || ''} ${meta?.tabName || ''}`,
    });
    if (!sportCheck.ok) return;

    if (m3u8ByUrl.has(cleanUrl)) {
      const ex = m3u8ByUrl.get(cleanUrl);
      const exParts = parseTitle(ex.title);
      const ov =
        meta.selectedCasterOverride && isValidCaster(meta.selectedCasterOverride)
          ? formatBlv(meta.selectedCasterOverride)
          : '';
      ex.title = composeTitle({
        hourDate: parts.hourDate || exParts.hourDate,
        matchName: parts.matchName || exParts.matchName,
        caster: ov || (exParts.caster && exParts.caster !== 'Chưa rõ BLV' ? exParts.caster : parts.caster),
      });
      ex.leagueLogo = cleanLogo(ex.leagueLogo || logo);
      return;
    }

    const title = composeTitle({
      hourDate: parts.hourDate,
      matchName: parts.matchName,
      caster: pickCasterForStream(meta, cleanUrl),
    });

    const fresh = evaluateFreshness({
      item: meta?.rawItem || null,
      hourDate: parts.hourDate || meta?.hourDate || '',
      isLive: Boolean(meta?.isLive),
      contextText: meta?.tabName || '',
      hasLiveStream: true,
    });
    if (!fresh.keep) return;

    m3u8ByUrl.set(cleanUrl, {
      matchId: meta.id || '',
      title,
      leagueLogo: logo,
      isLive: true,
      tabName: meta.tabName || 'Đang Diễn Ra',
      matchPageUrl: meta.url || pageUrl || TARGET_URL,
      url: cleanUrl,
      headers: {
        'user-agent': headers['user-agent'] || device.userAgent,
        referer: headers['referer'] || pageUrl || meta.url || TARGET_URL,
        origin: headers['origin'] || new URL(TARGET_URL).origin,
      },
    });
    log('M3U8', `[${title}] (${logo}) Bắt được luồng .m3u8 thật: ${cleanUrl}`);
  };

  const attachPage = (pg) => {
    pg.setDefaultTimeout(GOTO_TIMEOUT_MS);
    pg.on('request', (req) => {
      const u = req.url();
      const t = req.resourceType();
      const snap = activeMatch ? { ...activeMatch } : null;
      if (isLikelyApi(u, t) && !apiMap.has(u)) apiMap.set(u, { url: u, method: req.method(), resourceType: t, status: null });
      if (t === 'subframe' || u.includes('embed') || u.includes('player')) iframeSet.add(u);
      recordM3u8(u, req.headers(), pg.url(), snap);
    });
    pg.on('response', async (res) => {
      const u = res.url();
      const snap = activeMatch ? { ...activeMatch } : null;
      if (apiMap.has(u)) apiMap.get(u).status = res.status();
      const reqH = res.request().headers();
      recordM3u8(u, reqH, pg.url(), snap);

      const ct = (res.headers()['content-type'] || '').toLowerCase();
      if (res.ok() && (ct.includes('json') || isLikelyApi(u, res.request().resourceType()))) {
        try {
          const j = await res.json();
          if (extractMatchArray(j).length > 0) {
            if (u.includes('live.json')) liveJson = j;
            apiPayloads.push(j);
          }
        } catch {}
      }
      if (res.ok() && !u.includes('.ts') && (ct.includes('json') || ct.includes('text') || ct.includes('mpegurl'))) {
        try {
          const txt = await res.text();
          if (txt && txt.length <= 500000 && txt.includes('.m3u8')) {
            for (const found of extractM3u8List(txt)) recordM3u8(found, reqH, pg.url(), snap);
          }
        } catch {}
      }
    });
  };

  context.on('page', attachPage);
  const page = await context.newPage();
  attachPage(page);

  async function interactPlayer(pg, beforeCnt) {
    for (const sel of PLAYER_SELECTORS) {
      if (timeUp() || m3u8ByUrl.size > beforeCnt) break;
      const loc = pg.locator(sel).first();
      if ((await pg.locator(sel).count().catch(() => 0)) > 0) {
        await loc.click({ timeout: 900, force: true }).catch(() => {});
        await pg.waitForTimeout(450);
      }
    }
    for (const fr of pg.frames()) {
      const fUrl = fr.url();
      if (fUrl && fUrl !== 'about:blank') {
        iframeSet.add(fUrl);
        if (isM3u8Url(fUrl)) recordM3u8(fUrl, {}, pg.url(), activeMatch ? { ...activeMatch } : null);
      }
    }
  }

  async function switchCasters(pg, curMatch) {
    const list = Array.isArray(curMatch?.casterList) ? curMatch.casterList : [];
    if (list.length <= 1 || timeUp()) return;
    const curNorm = normText(parseTitle(curMatch.title).caster);
    for (const name of list.slice(0, 4)) {
      if (timeUp()) break;
      if (normText(name) === curNorm) continue;
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const btn = pg.locator('button, a, span, div').filter({ hasText: new RegExp(`^\\s*(?:BLV\\s*[:\\-]?\\s*)?${esc}\\s*$`, 'i') }).first();
      if ((await btn.count().catch(() => 0)) > 0) {
        activeMatch = { ...curMatch, selectedCasterOverride: name };
        await btn.click({ timeout: 1000, force: true }).catch(() => {});
        await pg.waitForTimeout(800);
      }
    }
    if (activeMatch) delete activeMatch.selectedCasterOverride;
  }

  async function gotoRetry(pg, url, title) {
    try {
      await pg.goto(url, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS });
      await pg.waitForTimeout(SETTLE_WAIT_MS);
    } catch (err) {
      log('WARN', `Timeout lần 1 "${title}", thử lại: ${err.message}`);
      await pg.goto(url, { waitUntil: 'commit', timeout: Math.min(GOTO_TIMEOUT_MS + 5000, 22000) });
      await pg.waitForTimeout(SETTLE_WAIT_MS + 700);
    }
  }

  try {
    const livePromise = fetchLiveJson(context, LIVE_JSON_URL, TARGET_URL);
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS }).catch((e) =>
      log('WARN', `Lỗi tải trang chính: ${e.message}`)
    );
    await page.waitForTimeout(1200);

    const domById = new Map();
    const allDom = [];
    const addDom = (batch) => {
      for (const it of batch) {
        allDom.push(it);
        if (it.id && !domById.has(it.id)) domById.set(it.id, it);
      }
    };

    addDom(await collectDomLinks(page, TARGET_URL, ''));
    for (const tab of ['Đang Diễn Ra', 'Sắp Diễn Ra']) {
      if (timeUp()) break;
      addDom(await scanTab(page, TARGET_URL, tab));
    }

    liveJson = (await livePromise) || liveJson;
    const nowMs = Date.now();
    let targets = buildMatchesFromPayloads(
      [...(liveJson ? [liveJson] : []), ...apiPayloads],
      TARGET_URL,
      domById,
      registry,
      nowMs
    );

    const seenUrls = new Set(targets.map((m) => m.url).filter(Boolean));
    const seenKeys = new Set(
      targets.map((m) => (m.id ? `id:${m.id}` : `title:${normText(parseTitle(m.title).matchName)}|${m.hourDate || ''}`))
    );

    for (let i = 0; i < allDom.length; i++) {
      const d = allDom[i];
      if (!d.href || seenUrls.has(d.href) || !isLikelyMatchUrl(d.href, d.text)) continue;
      const apiM = d.id ? registry.get(d.id) : null;
      const p = parseTextBlock(d.text, d.href, d.caster, d.tabName);
      const ap = parseTitle(apiM?.title || '');
      const hourDate = ap.hourDate || p.hourDate;
      const matchName = ap.matchName || p.matchName;
      const leagueLogo = cleanLogo(apiM?.leagueLogo || d.leagueLogo || '');
      const key = d.id ? `id:${d.id}` : `title:${normText(matchName)}|${hourDate}`;
      if (seenKeys.has(key)) continue;

      if (!hasValidLeagueLogo(leagueLogo)) {
        log('FILTER_LOGO', `Bỏ trận DOM không có logo giải: [${hourDate || 'Chưa rõ giờ'}] ${matchName || d.href}`);
        continue;
      }

      const sportCheck = isFootballEvent({
        item: apiM?.rawItem || null,
        matchName,
        leagueTitle: apiM?.leagueTitle || '',
        leagueLogo,
        contextText: `${d.text} ${d.tabName}`,
      });
      if (!sportCheck.ok) continue;

      const fresh = evaluateFreshness({
        item: apiM?.rawItem || null,
        hourDate,
        isLive: apiM ? apiM.isLive : isLiveItem(null, d.text),
        contextText: `${d.text} ${d.tabName}`,
        nowMs,
      });
      if (!fresh.keep) continue;

      seenUrls.add(d.href);
      seenKeys.add(key);
      targets.push({
        id: d.id || `dom-${i + 1}`,
        hourDate,
        matchName,
        leagueTitle: apiM?.leagueTitle || '',
        title: composeTitle({ hourDate, matchName, caster: ap.caster || p.caster }),
        leagueLogo,
        casterList: apiM?.casterList || (p.caster ? [p.caster] : []),
        streamCasterMap: apiM?.streamCasterMap || new Map(),
        url: d.href,
        isLive: apiM ? apiM.isLive : isLiveItem(null, d.text),
        tabName: d.tabName || 'Đang Diễn Ra',
      });
    }

    const finalKeys = new Set();
    targets = targets
      .filter((m) => {
        if (!hasValidLeagueLogo(m.leagueLogo)) return false;
        if (!m.url || !isLikelyMatchUrl(m.url, m.title)) return false;
        const k = m.id ? `id:${m.id}` : `title:${normText(parseTitle(m.title).matchName)}|${m.hourDate || ''}`;
        if (finalKeys.has(k)) return false;
        finalKeys.add(k);
        return true;
      })
      .sort((a, b) => (a.isLive !== b.isLive ? (a.isLive ? -1 : 1) : getSortKey(a.hourDate) - getSortKey(b.hourDate)))
      .slice(0, MAX_MATCHES);

    for (const m of targets) {
      if (m.id && !registry.has(m.id)) registry.set(m.id, m);
      if (m.url && !registry.has(m.url)) registry.set(m.url, m);
    }

    log('INFO', `Tổng số trận bóng đá có logo giải sẽ mở: ${targets.length}`);

    for (const match of targets) {
      if (timeUp()) break;
      activeMatch = { ...match };
      const beforeCnt = m3u8ByUrl.size;
      log('MATCH', `[${match.tabName}] Đang mở: "${match.title}" -> ${match.url}`);
      try {
        await gotoRetry(page, match.url, match.title);
        const ref = await refineMatchFromPage(page, activeMatch, registry);
        Object.assign(activeMatch, ref);
        if (match.id) registry.set(match.id, { ...activeMatch });

        if (!hasValidLeagueLogo(activeMatch?.leagueLogo)) {
          log('FILTER_LOGO', `Loại sau khi mở trang (không có logo giải): "${activeMatch.title}"`);
          continue;
        }

        const postSportCheck = isFootballEvent({
          item: activeMatch?.rawItem || null,
          matchName: parseTitle(activeMatch.title).matchName,
          leagueTitle: activeMatch?.leagueTitle || '',
          leagueLogo: activeMatch?.leagueLogo || '',
          contextText: `${activeMatch?.pageContext || ''} ${match.tabName}`,
        });
        if (!postSportCheck.ok) {
          log('FILTER_SPORT', `Loại sau khi mở trang (${postSportCheck.reason}): "${activeMatch.title}"`);
          continue;
        }

        await interactPlayer(page, beforeCnt);
        await switchCasters(page, activeMatch);
      } catch (err) {
        log('WARN', `Lỗi mở trận "${match.title}": ${err.message}`);
      }
      scannedLog.push({
        id: match.id,
        title: activeMatch.title,
        leagueLogo: activeMatch.leagueLogo || '',
        tabName: match.tabName,
        isLive: match.isLive,
        url: match.url,
        capturedM3u8Count: m3u8ByUrl.size - beforeCnt,
      });
    }
    activeMatch = null;
  } catch (err) {
    log('ERROR', `Lỗi chạy bot: ${err.message}`);
  } finally {
    await browser.close().catch(() => {});
  }

  const m3u8Entries = Array.from(m3u8ByUrl.values())
    .filter((st) => hasValidLeagueLogo(st.leagueLogo))
    .sort((a, b) => {
      const kA = getSortKey(parseTitle(a.title).hourDate || '');
      const kB = getSortKey(parseTitle(b.title).hourDate || '');
      return kA !== kB ? kA - kB : String(a.title || '').localeCompare(String(b.title || ''), 'vi');
    });

  log('SUMMARY', `Hoàn tất: bắt được ${m3u8Entries.length} luồng .m3u8 bóng đá có logo giải.`);
  for (const st of m3u8Entries) {
    log('M3U8_ITEM', `  - ${st.title} (${st.leagueLogo}) -> ${st.url}`);
  }

  const outDir = path.resolve('output');
  await fs.mkdir(outDir, { recursive: true });
  const m3uText = m3u8Entries.length > 0 ? buildM3u(m3u8Entries, device.userAgent) : '#EXTM3U\n';

  await fs.writeFile(
    path.join(outDir, 'result.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        elapsedMs: Date.now() - startTime,
        targetUrl: TARGET_URL,
        liveJsonUrl: LIVE_JSON_URL,
        groupName: GROUP_NAME,
        onlyFootball: ONLY_FOOTBALL,
        requireLeagueLogo: true,
        maxPastHours: MAX_PAST_HOURS,
        m3u8StreamCount: m3u8Entries.length,
        apiCount: apiMap.size,
        iframeCount: iframeSet.size,
        scannedMatches: scannedLog,
        apiEndpoints: Array.from(apiMap.values()),
        iframes: Array.from(iframeSet),
        m3u8Streams: m3u8Entries,
      },
      null,
      2
    ),
    'utf8'
  );
  await fs.writeFile(path.join(outDir, 'matches.m3u'), m3uText, 'utf8');
  await fs.writeFile(path.resolve('matches.m3u'), m3uText, 'utf8');
  log('INFO', 'Đã ghi xong output/result.json, output/matches.m3u và matches.m3u.');
}

main().catch((err) => {
  log('FATAL', err.stack || err.message);
  process.exit(1);
});

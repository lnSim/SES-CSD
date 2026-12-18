/** Code.gs (FULL - multi-sheet + analysis JOIN + 로드아웃 게시판) **/

const DEFAULT_SHEET_ID = SpreadsheetApp.getActiveSpreadsheet().getId();

/**
 * 기본 정보 시트 설정 (weapon_stat / stratagem_stat / armor)
 * - sheetName : 스프레드시트 탭 이름
 * - type      : 프론트 itemsByType 키 (null이면 행의 type 컬럼 값 사용)
 */
const SHEET_CONFIG = [
  { sheetName: "armor",         type: "armor",     fallbackType: "armor"    },
  { sheetName: "weapon_stat",   type: null,        fallbackType: "주무기"   },
  { sheetName: "stratagem_stat",type: "stratagem", fallbackType: "stratagem"},
  { sheetName: "booster",       type: "booster",   fallbackType: "booster"  },  // 부스터 (아이콘: /icons/booster/{id}.svg)
];

/**
 * 분석 데이터 시트 설정
 * - sheetName : 스프레드시트 탭 이름
 * - target    : 병합 대상 ("weapon" | "stratagem")
 */
const ANALYSIS_CONFIG = [
  { sheetName: "analysis_weapon",    target: "weapon"    },
  { sheetName: "analysis_stratagem", target: "stratagem" },
];

/**
 * 독립 데이터 시트 설정 (id JOIN 없이 배열로 반환)
 * - fillDown : 빈 칸을 바로 위 행 값으로 채울지 (병합 셀 대비, 기본 true)
 *   Req. 시트는 빈 칸(excludeTables/flying 등)이 "없음"을 뜻하므로 false
 */
const EXTRA_CONFIG = [
  { sheetName: "structure",        key: "structures"   },
  { sheetName: "Req.",             key: "requirements", fillDown: false },  // 26.12.18 — requirement(Fix) → Req. (base/faction/special/table 구조)
  { sheetName: "flying_enemyinfo", key: "flyingEnemies"},
  { sheetName: "taginfo",          key: "tagInfo"      },
];

/** armorPen. 수치(float 문자열) → 정수 문자열. 비수치("비살상" 등)는 그대로. */
function normalizeArmorPen(v) {
  var str = String(v || "").trim();
  if (!str) return "";
  var n = parseFloat(str);
  return isNaN(n) ? str : String(Math.round(n));
}

/** CORS 프리플라이트 대응 */
function doOptions() {
  return withCors(ContentService.createTextOutput(""));
}

function doGet(e) {
  // 게시판 목록 조회: ?action=board
  var action = e && e.parameter ? String(e.parameter.action || "") : "";
  if (action === "board") return jsonOut(boardList());

  try {
    const ss = SpreadsheetApp.openById(DEFAULT_SHEET_ID);

    // ── 1. 분석 데이터 로드 (id → 분석값 맵) ──────────────────────
    const analysisMap = loadAnalysisMap(ss);

    // ── 2. 기본 정보 시트 로드 + 분석 데이터 JOIN ─────────────────
    const allItems = loadStatSheets(ss, analysisMap);

    // ── 3. 독립 데이터 시트 로드 ──────────────────────────────────
    const extraData = loadExtraSheets(ss);

    return jsonOut({
      items: allItems,
      ...extraData,
      meta: {
        count:     allItems.length,
        updatedAt: new Date().toISOString(),
      },
    });

  } catch (err) {
    return jsonOut({ error: String(err && err.message ? err.message : err) });
  }
}

/**
 * 분석 시트(analysis_weapon / analysis_stratagem)를 읽어
 * { [id]: { ...분석값 } } 형태의 맵으로 반환
 */
function loadAnalysisMap(ss) {
  const map = {};

  for (const cfg of ANALYSIS_CONFIG) {
    const sh = ss.getSheetByName(cfg.sheetName);
    if (!sh) {
      Logger.log("Analysis sheet not found: " + cfg.sheetName);
      continue;
    }

    const values = sh.getDataRange().getValues();
    if (!values || values.length < 2) continue;

    const headers = values[0].map(function(h) {
      return String(h || "").trim().toLowerCase();
    });
    const idx = {};
    headers.forEach(function(h, i) { idx[h] = i; });

    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var id  = cell(row, idx, "id");
      if (!id) continue;

      map[id] = {
        // 공통 수치
        armorPen:    normalizeArmorPen(cell(row, idx, "armorpen.")),
        ergo:        cell(row, idx, "ergo"),
        range:       cell(row, idx, "range"),
        minRange:    numOrNull(cell(row, idx, "min.range")),
        vsHorde:     numOrZero(cell(row, idx, "vshorde")),
        vsTarget:    numOrZero(cell(row, idx, "vstarget")),
        vsAntitank:  numOrZero(cell(row, idx, "vsantitank")),
        demo:        numOrNull(cell(row, idx, "demo")),
        expRisk:     cell(row, idx, "exp.risk?"),
        stability:   numOrNull(cell(row, idx, "안정성 값")),
        demoAmount:  numOrNull(cell(row, idx, "demo.amount")),

        // weapon 전용
        autofire:    cell(row, idx, "autofire?"),
        supRisk:     cell(row, idx, "sup.risk"),

        // stratagem 전용
        cit:         cell(row, idx, "cit"),
        cdt:         cell(row, idx, "cdt"),
        mobility:    cell(row, idx, "mobility?"),
        stabilityBonus: numOrNull(cell(row, idx, "stability")),
      };
    }
  }

  return map;
}

/**
 * 기본 정보 시트(weapon_stat / stratagem_stat / armor)를 읽고
 * 분석 맵과 JOIN해서 allItems 배열 반환
 */
function loadStatSheets(ss, analysisMap) {
  const allItems = [];

  for (const cfg of SHEET_CONFIG) {
    const sh = ss.getSheetByName(cfg.sheetName);
    if (!sh) {
      Logger.log("Stat sheet not found: " + cfg.sheetName);
      continue;
    }

    const values = sh.getDataRange().getValues();
    if (!values || values.length < 2) continue;

    const headers = values[0].map(function(h) {
      return String(h || "").trim().toLowerCase();
    });
    const idx = {};
    headers.forEach(function(h, i) { idx[h] = i; });

    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var id  = cell(row, idx, "id");
      if (!id) continue;

      var rowType = cell(row, idx, "type");
      var type    = cfg.type || rowType || cfg.fallbackType;
      var wbr     = cell(row, idx, "wbrequirement") || "기본";
      var unlock  = cell(row, idx, "unlock");

      // 분석 데이터 병합 (없으면 빈 객체)
      var analysis = analysisMap[id] || {};

      allItems.push({
        id:            String(id),
        type:          type,
        stratType:     String(rowType || ""),
        name_ko:       cell(row, idx, "name_ko"),
        desc:          cell(row, idx, "desc"),
        icon:          normalizeIconPath(cell(row, idx, "icon")),
        wbrequirement: String(wbr),
        unlock:        String(unlock || ""),
        acquireLabel:  buildAcquireLabel(wbr, unlock),
        // 이미지 폴더 경로 호환을 위해 기존 시트명 유지
        sheet:         cfg.sheetName === "weapon_stat"    ? "weapon"
                     : cfg.sheetName === "stratagem_stat" ? "stratagem"
                     : cfg.sheetName,

        // armor 전용
        passive:       cell(row, idx, "passive"),
        armorValue:    normalizeArmorValue(cell(row, idx, "armorvalue")),
        affect:        cell(row, idx, "affect"),
        passiveInfo:   cell(row, idx, "passiveinfo"),

        // weapon_stat 전용
        weaponType:    cell(row, idx, "weapontype"),
        subType:       cell(row, idx, "subtype"),
        trait1:        cell(row, idx, "special trait1"),
        trait2:        cell(row, idx, "special trait2"),
        trait3:        cell(row, idx, "special trait3"),
        sreload:       cell(row, idx, "s/reload?"),
        responseTime:  cell(row, idx, "responsetime"),

        // 분석 데이터 (analysis_weapon / analysis_stratagem JOIN)
        armorPen:      String(analysis.armorPen    || ""),
        ergo:          String(analysis.ergo        || ""),
        range:         String(analysis.range       || ""),
        minRange:      analysis.minRange   != null ? analysis.minRange   : null,
        vsHorde:       analysis.vsHorde    != null ? analysis.vsHorde    : 0,
        vsTarget:      analysis.vsTarget   != null ? analysis.vsTarget   : 0,
        vsAntitank:    analysis.vsAntitank != null ? analysis.vsAntitank : 0,
        demo:          analysis.demo       != null ? analysis.demo       : null,
        expRisk:       String(analysis.expRisk     || ""),
        stability:     analysis.stability  != null ? analysis.stability  : null,
        demoAmount:    analysis.demoAmount != null ? analysis.demoAmount : null,

        // weapon 전용 분석
        autofire:      String(analysis.autofire    || ""),
        supRisk:       String(analysis.supRisk     || ""),

        // stratagem 전용 분석
        cit:           String(analysis.cit         || ""),
        cdt:           String(analysis.cdt         || ""),
        mobility:      String(analysis.mobility    || ""),
        stabilityBonus:analysis.stabilityBonus != null ? analysis.stabilityBonus : null,
      });
    }
  }

  return allItems;
}

/**
 * 독립 데이터 시트(structure / requirement / flyingEnemies)를
 * 행 배열 그대로 반환
 */
function loadExtraSheets(ss) {
  const result = {};

  for (const cfg of EXTRA_CONFIG) {
    const sh = ss.getSheetByName(cfg.sheetName);
    if (!sh) {
      Logger.log("Extra sheet not found: " + cfg.sheetName);
      result[cfg.key] = [];
      continue;
    }

    const values = sh.getDataRange().getValues();
    if (!values || values.length < 2) {
      result[cfg.key] = [];
      continue;
    }

    const headers = values[0].map(function(h) {
      return String(h || "").trim();
    });

    const rows = [];
    // 병합 셀 대비: 컬럼별 마지막 값 기억
    var lastValues = {};
    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var obj = {};
      var hasValue = false;
      headers.forEach(function(h, i) {
        if (!h || h.startsWith("Unnamed")) return;
        var v = row[i];
        var str = (v === null || v === undefined) ? "" : String(v).trim();
        // 빈값이면 이전 행 값으로 채움 (faction 같은 병합 셀 대비) — fillDown:false 시트는 제외
        if (!str && cfg.fillDown !== false && lastValues[h]) str = lastValues[h];
        if (str) { lastValues[h] = str; hasValue = true; }
        obj[h] = str;
      });
      if (hasValue) rows.push(obj);
    }

    result[cfg.key] = rows;
  }

  return result;
}

/* ── helpers ── */

function cell(row, idx, key) {
  var i = idx[String(key).toLowerCase()];
  if (i === undefined) return "";
  var v = row[i];
  return (v === null || v === undefined) ? "" : String(v).trim();
}

function numOrZero(v) {
  var n = Number(v);
  return isFinite(n) ? n : 0;
}

function numOrNull(v) {
  if (v === "" || v === null || v === undefined) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

function normalizeIconPath(v) {
  if (!v) return "";
  return String(v).trim();
}

function normalizeArmorValue(v) {
  var str = String(v || "").trim();
  if (!str) return "";
  var n = Number(str);
  return Number.isFinite(n) ? n : str;
}

function buildAcquireLabel(wbrequirement, unlock) {
  var wb = String(wbrequirement || "").trim();
  var u  = String(unlock || "").trim();
  if (!wb || wb === "기본") return "기본";
  if (wb.includes("슈퍼") && wb.includes("스토어")) {
    return u ? ("슈퍼 스토어 · " + u) : "슈퍼 스토어";
  }
  return u ? (wb + " · " + u + "페이지") : wb;
}

function jsonOut(obj) {
  var out = ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
  return withCors(out);
}

function withCors(out) {
  try {
    out.setHeader("Access-Control-Allow-Origin", "*");
    out.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    out.setHeader("Access-Control-Allow-Headers", "Content-Type");
  } catch (e) {}
  return out;
}
function testSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const names = ["structure", "Req.", "flying_enemyinfo", "taginfo"];
  names.forEach(name => {
    const sh = ss.getSheetByName(name);
    Logger.log(name + " → " + (sh ? "찾음 (" + sh.getLastRow() + "행)" : "없음"));
  });
}

/* ═══════════════════════════════════════════════════════════════
 *  로드아웃 게시판 (별도 스프레드시트: SES-CSD Loadout lobby(DB))
 *  - 조회 : GET  ?action=board                → { ok, posts:[...] }
 *  - 쓰기 : POST (Content-Type: text/plain, 본문 JSON)
 *      { action:"post",   code, name, faction, nickname, desc, password, clientId }
 *      { action:"delete", id, password }
 *      { action:"like",   id, delta:+1|-1 }
 *      { action:"mine",   nickname, password }   → 작성자+비밀번호가 일치하는 내 게시글 id 목록
 *  - 관리자 숨김: board 시트 hidden 열 체크 → 목록에서 제외
 *  - 비밀번호는 SHA-256 해시로만 저장, 목록에는 내려보내지 않음
 * ═══════════════════════════════════════════════════════════════ */

// 배포 확인용 — ?action=board 응답에 표시 (코드 교체 후 새 버전 배포가 반영됐는지 확인)
const BOARD_CODE_VERSION   = "26.11.27-c";  // c: 부스터 시트 추가
const BOARD_SPREADSHEET_ID = "1JJNH-IvHRmgjFCbz0_8F5-KalWyTCN3n3_Jp7kJU0jw";
const BOARD_SHEET_NAME     = "board";
const BOARD_HEADERS        = ["id","createdAt","code","name","faction","nickname","desc","pwHash","likes","hidden"];

const BOARD_LIMITS = { name:30, nickname:16, desc:300, code:600, pwMin:4, pwMax:32 };
const BOARD_FACTIONS       = ["테르미니드","오토마톤","일루미닛","팩션 범용"];
// 이전 명칭 → 현재 명칭 (기존 게시글 / 구버전 화면 호환)
function normalizeFaction(f) { return f === "전체 공용" ? "팩션 범용" : f; }
const BOARD_CODE_PREFIX    = "SES-";

const BOARD_CACHE_KEY      = "board_list_v1";   // 목록 캐시 (분할 저장)
const BOARD_CACHE_TTL_SEC  = 60;                // 새 글은 최대 60초 뒤 반영 (쓰기 시 즉시 무효화)
const BOARD_CACHE_CHUNK    = 90000;             // CacheService 값 1개 최대 100KB → 90KB 단위로 분할

// ★ 게시 빈도 제한 (26.11.27 정식 배포부터 적용) — 테스트할 때 잠시 끄려면 false
const BOARD_RATE_LIMIT_ENABLED  = true;
const BOARD_POST_INTERVAL_SEC   = 30;  // 같은 브라우저(clientId): 30초에 1회
const BOARD_GLOBAL_POST_PER_MIN = 40;  // 사이트 전체: 1분에 40건

/** 최초 1회 편집기에서 실행: board 시트/헤더/체크박스 설정 */
function setupBoardSheet() {
  const ss = SpreadsheetApp.openById(BOARD_SPREADSHEET_ID);
  let sh = ss.getSheetByName(BOARD_SHEET_NAME);
  if (!sh) {
    const sheets = ss.getSheets();
    // 헤더를 미리 적어둔 첫 시트가 있으면 이름만 board로 변경
    if (sheets.length === 1 && String(sheets[0].getRange("A1").getValue()).trim() === "id") {
      sh = sheets[0];
      sh.setName(BOARD_SHEET_NAME);
    } else {
      sh = ss.insertSheet(BOARD_SHEET_NAME);
    }
  }
  sh.getRange(1, 1, 1, BOARD_HEADERS.length).setValues([BOARD_HEADERS]).setFontWeight("bold");
  sh.setFrozenRows(1);
  const maxRows = Math.max(sh.getMaxRows(), 1000);
  if (sh.getMaxRows() < maxRows) sh.insertRowsAfter(sh.getMaxRows(), maxRows - sh.getMaxRows());
  // 텍스트 열: 코드/이름/닉네임/설명/해시가 숫자·날짜로 바뀌지 않도록
  ["A","C","D","E","F","G","H"].forEach(function(col) {
    sh.getRange(col + "2:" + col + maxRows).setNumberFormat("@");
  });
  sh.getRange("B2:B" + maxRows).setNumberFormat("yyyy-mm-dd hh:mm:ss");
  sh.getRange("I2:I" + maxRows).setNumberFormat("0");
  sh.getRange("J2:J" + maxRows).insertCheckboxes();
  boardCacheClear();
  Logger.log("board 시트 준비 완료: " + ss.getName() + " / " + sh.getName());
}

/* ── 조회 ── */
function boardList() {
  try {
    const cached = boardCacheGet();
    if (cached) return { ok:true, version:BOARD_CODE_VERSION, rateLimit:BOARD_RATE_LIMIT_ENABLED, posts:cached, cached:true };

    const sh = boardSheet();
    const last = lastBoardDataRow(sh);
    const posts = [];
    if (last >= 2) {
      const values = sh.getRange(2, 1, last - 1, BOARD_HEADERS.length).getValues();
      for (var i = 0; i < values.length; i++) {
        const r = values[i];
        if (!r[0]) continue;
        if (r[9] === true || String(r[9]).toUpperCase() === "TRUE") continue; // 관리자 숨김
        posts.push({
          id:        String(r[0]),
          createdAt: r[1] instanceof Date ? r[1].toISOString() : String(r[1] || ""),
          code:      String(r[2] || ""),
          name:      String(r[3] || ""),
          faction:   normalizeFaction(String(r[4] || "")),
          nickname:  String(r[5] || ""),
          desc:      String(r[6] || ""),
          likes:     Number(r[8]) || 0,
        });
      }
    }
    posts.sort(function(a, b) { return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0; });
    boardCachePut(posts);
    return { ok:true, version:BOARD_CODE_VERSION, rateLimit:BOARD_RATE_LIMIT_ENABLED, posts:posts };
  } catch (err) {
    return { ok:false, error:"게시판을 불러오지 못했습니다. (" + errMsg(err) + ")" };
  }
}

/* ── 쓰기 ── */
function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (err) {
    return jsonOut({ ok:false, error:"잘못된 요청입니다." });
  }
  const action = String(body.action || "");
  try {
    if (action === "post")   return jsonOut(boardPost(body));
    if (action === "delete") return jsonOut(boardDelete(body));
    if (action === "like")   return jsonOut(boardLike(body));
    if (action === "mine")   return jsonOut(boardMine(body));
    return jsonOut({ ok:false, error:"알 수 없는 요청입니다." });
  } catch (err) {
    return jsonOut({ ok:false, error:"처리 중 오류가 발생했습니다. (" + errMsg(err) + ")" });
  }
}

function boardPost(b) {
  // ── 입력 검증 ──
  const code = cleanText(b.code, BOARD_LIMITS.code + 1).replace(/\s+/g, "");
  if (code.indexOf(BOARD_CODE_PREFIX) !== 0 || code.length > BOARD_LIMITS.code
      || !/^[A-Za-z0-9_-]+$/.test(code.slice(BOARD_CODE_PREFIX.length))) {
    return { ok:false, error:"올바른 로드아웃 코드가 아닙니다." };
  }
  const faction = normalizeFaction(cleanText(b.faction, 20));
  if (BOARD_FACTIONS.indexOf(faction) === -1) return { ok:false, error:"팩션을 선택해 주세요." };

  const name = cleanText(b.name, BOARD_LIMITS.name) || "이름 없는 로드아웃";
  const desc = cleanText(b.desc, BOARD_LIMITS.desc, true);
  let nickname = cleanText(b.nickname, BOARD_LIMITS.nickname);
  if (!nickname) nickname = "헬다이버 #" + randomHex(4);

  const password = String(b.password == null ? "" : b.password);
  if (password.length < BOARD_LIMITS.pwMin || password.length > BOARD_LIMITS.pwMax) {
    return { ok:false, error:"삭제 비밀번호는 " + BOARD_LIMITS.pwMin + "~" + BOARD_LIMITS.pwMax + "자로 입력해 주세요." };
  }

  // ── 게시 빈도 제한 ──
  const cache = CacheService.getScriptCache();
  const clientId = cleanText(b.clientId, 64).replace(/[^A-Za-z0-9_-]/g, "");
  if (BOARD_RATE_LIMIT_ENABLED && clientId && cache.get("rl_post_" + clientId)) {
    return { ok:false, error:"잠시 후 다시 게시해 주세요. (" + BOARD_POST_INTERVAL_SEC + "초에 1회)" };
  }
  const minuteKey = "rl_post_all_" + Math.floor(Date.now() / 60000);
  const globalCount = Number(cache.get(minuteKey) || 0);
  if (BOARD_RATE_LIMIT_ENABLED && globalCount >= BOARD_GLOBAL_POST_PER_MIN) {
    return { ok:false, error:"게시 요청이 많습니다. 잠시 후 다시 시도해 주세요." };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = boardSheet();
    // 문자로 시작하게 해서 시트가 숫자로 변환하지 않도록 (숫자 16자리는 정밀도 손실 위험)
    const id = "B" + Utilities.formatDate(new Date(), "Asia/Seoul", "yyMMddHHmmss") + randomHex(4);
    const now = new Date();
    // appendRow는 체크박스(FALSE)가 있는 마지막 행 뒤(1001행~)에 붙으므로, id 열 기준 첫 빈 행에 기록
    const row = lastBoardDataRow(sh) + 1;
    if (row > sh.getMaxRows()) {
      sh.insertRowsAfter(sh.getMaxRows(), 200);
      sh.getRange(row, 10, 200, 1).insertCheckboxes();
    }
    sh.getRange(row, 1, 1, BOARD_HEADERS.length).setValues([[
      id, now, safeCell(code), safeCell(name), faction, safeCell(nickname), safeCell(desc),
      safeCell(hashPassword(id, password)), 0, false,   // base64 해시가 '+'로 시작해도 수식으로 해석되지 않도록
    ]]);
    boardCacheClear();
    if (clientId) cache.put("rl_post_" + clientId, "1", BOARD_POST_INTERVAL_SEC);
    cache.put(minuteKey, String(globalCount + 1), 120);
    return { ok:true, post:{ id:id, createdAt:now.toISOString(), code:code, name:name, faction:faction, nickname:nickname, desc:desc, likes:0 } };
  } finally {
    lock.releaseLock();
  }
}

function boardDelete(b) {
  const id = cleanText(b.id, 40);
  const password = String(b.password == null ? "" : b.password);
  if (!id || !password) return { ok:false, error:"비밀번호를 입력해 주세요." };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = boardSheet();
    const row = findBoardRow(sh, id);
    if (!row) return { ok:false, error:"이미 삭제되었거나 존재하지 않는 게시글입니다." };
    const storedHash = String(sh.getRange(row, 8).getValue());
    if (storedHash !== hashPassword(id, password)) return { ok:false, error:"비밀번호가 일치하지 않습니다." };
    sh.deleteRow(row);
    boardCacheClear();
    return { ok:true, id:id };
  } finally {
    lock.releaseLock();
  }
}

function boardLike(b) {
  const id = cleanText(b.id, 40);
  const delta = Number(b.delta) < 0 ? -1 : 1;   // 추천 / 추천 취소
  if (!id) return { ok:false, error:"잘못된 요청입니다." };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = boardSheet();
    const row = findBoardRow(sh, id);
    if (!row) return { ok:false, error:"존재하지 않는 게시글입니다." };
    const cellRange = sh.getRange(row, 9);
    const likes = Math.max(0, (Number(cellRange.getValue()) || 0) + delta);
    cellRange.setValue(likes);
    boardCacheClear();
    return { ok:true, id:id, likes:likes };
  } finally {
    lock.releaseLock();
  }
}

/* ── 내 게시글 찾기: 작성자 이름 + 삭제 비밀번호 ──
 * 게시할 때 저장한 해시(id + 비밀번호)와 대조 → 이미 올라간 글도 찾을 수 있음
 * 비밀번호 대입 방지: 같은 작성자 이름으로 1분에 10회까지 */
const BOARD_MINE_TRIES_PER_MIN = 10;
function boardMine(b) {
  const nickname = cleanText(b.nickname, BOARD_LIMITS.nickname);
  const password = String(b.password == null ? "" : b.password);
  if (!nickname || !password) return { ok:false, error:"작성자와 비밀번호를 모두 입력해 주세요." };

  const cache = CacheService.getScriptCache();
  const triesKey = "rl_mine_" + Utilities.base64EncodeWebSafe(nickname).slice(0, 60) + "_" + Math.floor(Date.now() / 60000);
  const tries = Number(cache.get(triesKey) || 0);
  if (tries >= BOARD_MINE_TRIES_PER_MIN) return { ok:false, error:"시도 횟수가 많습니다. 1분 뒤에 다시 시도해 주세요." };
  cache.put(triesKey, String(tries + 1), 120);

  const sh = boardSheet();
  const last = lastBoardDataRow(sh);
  const ids = [];
  if (last >= 2) {
    const values = sh.getRange(2, 1, last - 1, BOARD_HEADERS.length).getValues();
    for (var i = 0; i < values.length; i++) {
      const r = values[i];
      const id = String(r[0] || "");
      if (!id) continue;
      if (r[9] === true || String(r[9]).toUpperCase() === "TRUE") continue;   // 관리자 숨김 글 제외
      if (String(r[5] || "").trim() !== nickname) continue;
      if (String(r[7] || "") === hashPassword(id, password)) ids.push(id);
    }
  }
  return { ok:true, ids:ids };
}

/* ── 게시판 helpers ── */
function boardSheet() {
  const sh = SpreadsheetApp.openById(BOARD_SPREADSHEET_ID).getSheetByName(BOARD_SHEET_NAME);
  if (!sh) throw new Error("board 시트가 없습니다. setupBoardSheet()를 먼저 실행하세요.");
  return sh;
}

/* id(A열)에 값이 있는 마지막 행 번호 (헤더만 있으면 1) — 체크박스만 있는 빈 행은 무시 */
function lastBoardDataRow(sh) {
  const last = sh.getLastRow();
  if (last < 2) return 1;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() !== "") return i + 2;
  }
  return 1;
}

/** 1회 실행: 1001행 이후 등 아래쪽에 떨어져 기록된 게시글을 2행부터 빈칸 없이 다시 정렬 */
function compactBoardRows() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = boardSheet();
    const last = sh.getLastRow();
    if (last < 2) { Logger.log("정리할 게시글이 없습니다."); return; }
    const values = sh.getRange(2, 1, last - 1, BOARD_HEADERS.length).getValues()
      .filter(function(r) { return String(r[0]).trim() !== ""; })
      .map(function(r) { return r.map(function(v) { return (typeof v === "string") ? safeCell(v) : v; }); });
    sh.getRange(2, 1, last - 1, BOARD_HEADERS.length - 1).clearContent();     // A~I 비우기
    sh.getRange(2, 10, last - 1, 1).uncheck();                                 // 숨김 체크 해제
    if (values.length) sh.getRange(2, 1, values.length, BOARD_HEADERS.length).setValues(values);
    boardCacheClear();
    Logger.log("게시글 " + values.length + "건을 2행부터 정리했습니다.");
  } finally {
    lock.releaseLock();
  }
}

function findBoardRow(sh, id) {
  const last = lastBoardDataRow(sh);
  if (last < 2) return 0;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) return i + 2;
  }
  return 0;
}

function hashPassword(id, password) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, id + ":" + password, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

/* 제어문자 제거 + 길이 제한 (multiline=true면 줄바꿈 허용, 최대 연속 2줄) */
function cleanText(v, max, multiline) {
  let str = String(v == null ? "" : v);
  str = multiline
    ? str.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "").replace(/\n{3,}/g, "\n\n")
    : str.replace(/[\u0000-\u001F\u007F]/g, " ");
  str = str.trim();
  return str.length > max ? str.slice(0, max) : str;
}

/* 시트 수식 주입 방지: = + - @ 로 시작하면 앞에 ' 추가 (셀에는 텍스트로 저장, 읽을 때 '는 빠짐) */
function safeCell(v) {
  const str = String(v == null ? "" : v);
  return /^[=+\-@]/.test(str) ? "'" + str : str;
}

function randomHex(n) {
  let out = "";
  while (out.length < n) out += Math.floor(Math.random() * 16).toString(16).toUpperCase();
  return out;
}

function errMsg(err) { return String(err && err.message ? err.message : err); }

/* 목록 캐시: 90KB 단위로 나눠 저장 (메타 키에 조각 수 기록) */
function boardCacheGet() {
  const cache = CacheService.getScriptCache();
  const meta = cache.get(BOARD_CACHE_KEY);
  if (!meta) return null;
  const n = Number(meta);
  const keys = [];
  for (var i = 0; i < n; i++) keys.push(BOARD_CACHE_KEY + "_" + i);
  const parts = cache.getAll(keys);
  let json = "";
  for (var j = 0; j < n; j++) {
    const p = parts[BOARD_CACHE_KEY + "_" + j];
    if (p == null) return null;
    json += p;
  }
  try { return JSON.parse(json); } catch (e) { return null; }
}
function boardCachePut(posts) {
  try {
    const json = JSON.stringify(posts);
    const chunks = {};
    let n = 0;
    for (var i = 0; i < json.length; i += BOARD_CACHE_CHUNK) {
      chunks[BOARD_CACHE_KEY + "_" + n] = json.slice(i, i + BOARD_CACHE_CHUNK);
      n++;
    }
    if (n === 0) { chunks[BOARD_CACHE_KEY + "_0"] = "[]"; n = 1; }
    const cache = CacheService.getScriptCache();
    cache.putAll(chunks, BOARD_CACHE_TTL_SEC);
    cache.put(BOARD_CACHE_KEY, String(n), BOARD_CACHE_TTL_SEC);
  } catch (e) { Logger.log("board cache put 실패: " + errMsg(e)); }
}
function boardCacheClear() {
  try { CacheService.getScriptCache().remove(BOARD_CACHE_KEY); } catch (e) {}
}

/** 편집기 테스트: 게시 → 조회 → 추천 → 삭제 (실행 후 로그 확인, 시트에는 흔적이 남지 않음) */
function testBoardFlow() {
  const posted = boardPost({ code:"SES-djF8dGVzdA", name:"테스트 로드아웃", faction:"테르미니드",
    nickname:"", desc:"게시판 동작 테스트", password:"1234", clientId:"" });
  Logger.log("게시: " + JSON.stringify(posted));
  if (!posted.ok) return;
  const listed = boardList();
  Logger.log("조회: " + listed.posts.length + "건, 첫 글=" + (listed.posts[0] && listed.posts[0].name));
  Logger.log("추천: " + JSON.stringify(boardLike({ id:posted.post.id, delta:1 })));
  Logger.log("잘못된 비밀번호 삭제: " + JSON.stringify(boardDelete({ id:posted.post.id, password:"0000" })));
  Logger.log("삭제: " + JSON.stringify(boardDelete({ id:posted.post.id, password:"1234" })));
}

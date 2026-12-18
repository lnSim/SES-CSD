import { useEffect, useRef, useState } from "react";
import { withAssetVersion, DEFAULT_ICON, RASTER_ICON_EXT } from "../assetVersion";

const s = (v) => String(v ?? "").trim();

function normalizeIconPath(p) {
  if (!p) return "";
  const v = String(p).trim();
  if (!v) return "";
  if (v.startsWith("/") || /^https?:\/\//i.test(v)) return v;
  return `/${v}`;
}

/* ── 아이템 sheet 기반 단일 확장자 결정 ──
 * stratagem → .svg 단일 / armor / weapon 등 → RASTER_ICON_EXT(.webp) 단일
 */
const PNG_TEMP_STRATAGEM_IDS = new Set([]); // .svg 파일 준비 완료 항목은 여기서 제거
function resolveExt(sheet, id) {
  if (String(sheet || "").toLowerCase() !== "stratagem") return RASTER_ICON_EXT; // 방어구·무기: webp
  if (id && PNG_TEMP_STRATAGEM_IDS.has(String(id))) return ".png";
  return ".svg";
}
function forceExt(url, ext) {
  return url.replace(/\.(png|svg|webp)$/i, ext);
}

function SlotImg({ src, alt, className, style, sheet, itemId }) {
  const raw     = normalizeIconPath(src) || DEFAULT_ICON;
  const ext     = resolveExt(sheet, itemId);
  const primary = forceExt(raw, ext);
  const [useDefault, setUseDefault] = useState(false); // 이미지 없음 → default.png로 대체
  const [dead, setDead] = useState(false);
  useEffect(() => { setUseDefault(false); setDead(false); }, [primary]);
  if (dead) return (
    <div style={{ display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
      width:"100%", height:"100%", color:"rgba(255,255,255,0.40)", fontSize:11,
      gap:2, textAlign:"center", lineHeight:1.3 }}>
      이미지<br/>준비중
    </div>
  );
  return (
    <img className={className} src={withAssetVersion(useDefault ? DEFAULT_ICON : primary)} alt={alt} draggable={false}
      style={{ background:"transparent", ...style }}
      onError={() => { if (!useDefault && primary !== DEFAULT_ICON) setUseDefault(true); else setDead(true); }}
    />
  );
}

/* ─────────────────────────────────────────────────────────────
 * 공통 상수 (SelectedPanel.jsx 와 동일하게 유지)
 * ───────────────────────────────────────────────────────────── */

/* 특성 태그 색상 (SelectedPanel의 TRAIT_BG / TRAIT_TEXT와 동일) */
const TRAIT_BG = {
  "소이":   "#ffcfc9", "폭발성": "#ffc8aa", "레이저": "#ffe5a0",
  "플라즈마":"#e6cff2", "아크":   "#0a53a8", "가스":   "#d4edbc",
  "기절":   "#d4edbc", "치유":   "#d4edbc",
  "한 손 파지":"#e8e8e8","단발 장전":"#e8e8e8","탄종/발사형식 변경":"#e8e8e8",
  "차지 업":"#e8e8e8","과열":"#e8e8e8","총검":"#e8e8e8","소음기":"#e8e8e8",
};
const TRAIT_TEXT_DARK = {
  "아크":"#ffffff",
  "한 손 파지":"#1a1a1a","단발 장전":"#1a1a1a","탄종/발사형식 변경":"#1a1a1a",
  "차지 업":"#1a1a1a","과열":"#1a1a1a","총검":"#1a1a1a","소음기":"#1a1a1a",
};
const TRAIT_COLOR_DEFAULT = "#e8eaed";

function getTraitStyle(t) {
  return { bg: TRAIT_BG[t] || TRAIT_COLOR_DEFAULT, color: TRAIT_TEXT_DARK[t] || "#1a1a1a" };
}

/* 6~21번: 태그 툴팁 설명 */
const TAG_TOOLTIP = {
  "소이":            "대상에게 유효한 사격을 가하면 불을 붙여 지속 피해를 줍니다.",
  "폭발성":          "구조물 파괴가 가능합니다. 폭발과 가까운 곳에서 피해를 받을 수 있으므로 주의하세요.",
  "레이저":          "사격에 의해 발생한 열을 관리하면 무한히 발사가 가능합니다.",
  "플라즈마":        "구조물 파괴가 불가능한 폭발 피해를 줍니다. 거리에 따라 투사체 속도가 느려집니다.",
  "아크":            "제한된 사거리를 가진 아크를 무한히 발사할 수 있습니다.",
  "가스":            "가스 피해를 줘 적을 혼란 상태로 만듭니다.",
  "기절":            "기절 효과를 줘 적을 잠시 멈추게 만듭니다.",
  "치유":            "피아식별 없이 대상을 치유합니다.",
  "한 손 파지":      "한 손으로 물건을 운송하는 중에도 무기를 사용할 수 있습니다.",
  "단발 장전":       "무기를 한 발씩 장전합니다.",
  "탄종/발사형식 변경":"무기에 발사형식이나 탄종을 변경하는 기능이 있습니다.",
  "차지 업":         "충전해서 발사할 수 있습니다.",
  "과열":            "사격시 무기가 과열되면 장갑 관통력이 상승합니다.(최대 중장갑 관통까지)",
  "총검":            "총검이 장착되어있어 근접 공격의 장갑 관통력과 피해량이 상승합니다.",
  "소음기":          "적이 가까운 거리에서도 격발 소음을 탐지할 수 없게 됩니다.",
};

/* 부착물 전환 길게 누르기 판정 시간(ms) / 손가락 이동 허용치(px) */
const VARIANT_HOLD_MS = 550;
const VARIANT_MOVE_TOL = 10;

export default function Slot({
  kind = "", def, picked, onClick, onClear,
  isPickerActive = false,
  warnBackpack = false, hideName = false,
  className = "",
  variant = null, // { isAlt, baseLabel, altLabel, onToggle } — 부착물 전환 무기일 때만
}) {
  const has         = !!picked;

  /* ── 부착물 전환: PC = 무기 이미지 길게 클릭 / 모바일 = 슬롯 길게 누르기 ── */
  const [holding, setHolding] = useState(false);
  const [flash, setFlash]     = useState(false);   // 전환 직후 짧은 강조
  const holdRef     = useRef(null);  // { timer, x, y, type }
  const suppressRef = useRef(false); // 길게 눌러 전환한 직후의 click 무시
  const touchRef    = useRef(false); // 직전 입력이 터치였는지 (contextmenu 처리용)
  const canVariant  = !!(variant && has);

  const cancelHold = () => {
    if (holdRef.current?.timer) clearTimeout(holdRef.current.timer);
    holdRef.current = null;
    setHolding(false);
  };
  useEffect(() => () => cancelHold(), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!canVariant) cancelHold(); }, [canVariant]); // eslint-disable-line react-hooks/exhaustive-deps

  const fireToggle = () => {
    variant?.onToggle?.();
    setFlash(true);
    setTimeout(() => setFlash(false), 450);
    try { navigator.vibrate?.(30); } catch { /* 진동 미지원 */ }
  };

  const onPointerDown = (e) => {
    touchRef.current = e.pointerType !== "mouse";
    if (!canVariant) return;
    if (e.target.closest?.("button")) return;               // 장비 해제/전환 버튼은 제외
    if (e.pointerType === "mouse") {
      if (e.button !== 0) return;
      if (!e.target.closest?.(".slotImageWrap")) return;    // PC: 무기 이미지 위에서만
    }
    cancelHold();
    const timer = setTimeout(() => {
      holdRef.current = null;
      setHolding(false);
      suppressRef.current = true;
      fireToggle();
    }, VARIANT_HOLD_MS);
    holdRef.current = { timer, x:e.clientX, y:e.clientY };
    setHolding(true);
  };
  const onPointerMove = (e) => {
    const h = holdRef.current;
    if (!h) return;
    if (Math.abs(e.clientX - h.x) > VARIANT_MOVE_TOL || Math.abs(e.clientY - h.y) > VARIANT_MOVE_TOL) cancelHold();
  };
  const handleClick = (e) => {
    if (suppressRef.current) { suppressRef.current = false; e.preventDefault(); e.stopPropagation(); return; }
    onClick?.(e);
  };
  // 모바일 길게 누르기 시 contextmenu 가 앱 전체로 전파되어 창을 닫는 문제 방지
  const onContextMenu = (e) => {
    if (canVariant && (touchRef.current || holdRef.current || suppressRef.current)) { e.preventDefault(); e.stopPropagation(); }
  };
  const isStratagem = kind === "stratagem";
  const isArmor     = kind === "armor";
  const isPrimary   = kind === "primary";

  const armorTag   = s(picked?.armorValue ?? "");
  const passiveTag = s(picked?.passive    ?? "");
  const traits     = picked ? [s(picked.trait1),s(picked.trait2),s(picked.trait3)].filter(Boolean) : [];


  /* 주무기 첫 번째 pill = weaponType (무기 소분류) */
  const weaponType = s(picked?.weaponType ?? "");

  const kindClass = kind && !isStratagem
    ? `slot${kind.charAt(0).toUpperCase()}${kind.slice(1)}`
    : "";

  return (
    <div
      className={["slotCard", has?"picked":"", isStratagem?"slotStratagem":"", kindClass, isPickerActive?"pickerActive":"",
        canVariant?"slotVariant":"", canVariant&&variant.isAlt?"slotVariantAlt":"", holding?"slotVariantHolding":"", flash?"slotVariantFlash":"",
        className].filter(Boolean).join(" ")}
      onClick={handleClick} role="button" tabIndex={0}
      onKeyDown={e => { if(e.key==="Enter"||e.key===" ") onClick?.(); }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={cancelHold} onPointerCancel={cancelHold} onPointerLeave={cancelHold}
      onContextMenu={onContextMenu}
      title={has ? `${picked.name_ko||""}\n${picked.desc||""}${canVariant ? `\n(길게 눌러 ${variant.altLabel} 전환)` : ""}` : "클릭해서 선택"}
    >

      {/* ── 방어구 ── */}
      {isArmor && (
        <>
          {/* 1행: 타이틀 + 장비 해제 */}
          <div className="slotTop slotTopArmor">
            <div className="slotTitle">{def.titleKo}</div>
            <div className="slotTopArmorRight">
              {has && (
                <button className="slotClearText" onClick={e=>{e.stopPropagation();onClear();}} type="button">장비 해제</button>
              )}
            </div>
          </div>
          {/* 이미지 영역 */}
          <div className="slotBody slotBodyArmor">
            {!has && <div className="slotEmpty">미선택</div>}
            {has && (
              <div className="slotPreview">
                {warnBackpack && <div className="stratWarnDot" />}
                <div className="slotImageWrap">
                  <SlotImg className="slotImage slotImageArmor" src={picked.icon} alt={picked.name_ko||picked.id} sheet={picked.sheet} itemId={picked.id} />
                </div>
                {/* 하단: 패시브 + 이름 */}
                <div className="slotText slotTextArmor">
                  {passiveTag && <div className="slotPassive">{passiveTag}</div>}
                  <div className="slotName slotNameArmor">{picked.name_ko || "이름 없음"}</div>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ── 주무기 ── */}
      {isPrimary && (
        <>
          <div className="slotTop">
            <div className="slotTitle">{def.titleKo}</div>
            {has && (
              <button className="slotClearText" onClick={e=>{e.stopPropagation();onClear();}} type="button">장비 해제</button>
            )}
          </div>
          <div className="slotBody slotBodyPrimary">
            {!has && <div className="slotEmpty">미선택</div>}
            {has && (
              <div className="slotPreview">
                {warnBackpack && <div className="stratWarnDot" />}
                <div className="slotImageWrap">
                  <SlotImg className="slotImage slotImagePrimary" src={picked.icon} alt={picked.name_ko||picked.id} sheet={picked.sheet} itemId={picked.id} />
                </div>
                {canVariant && (
                  <>
                    {/* 길게 누르는 동안 하단 진행 바 */}
                    <div className="slotVariantHoldBar" style={{ animationDuration:`${VARIANT_HOLD_MS}ms` }} />
                    <button type="button" className="slotVariantBtn"
                      onPointerDown={e=>e.stopPropagation()}
                      onClick={e=>{ e.stopPropagation(); fireToggle(); }}
                      title={`${variant.baseLabel} ↔ ${variant.altLabel} 전환`}
                      aria-pressed={variant.isAlt}>
                      <span className={!variant.isAlt ? "on" : ""}>{String(variant.baseLabel||"").split(" ")[0]}</span>
                      <span className="slotVariantSwap" aria-hidden="true">⇄</span>
                      <span className={variant.isAlt ? "on" : ""}>{String(variant.altLabel||"").split(" ")[0]}</span>
                    </button>
                    {/* 모바일: 버튼 대신 현재 부착물 표시 (슬롯을 꾹 눌러 전환) */}
                    <div className="slotVariantLabel">{variant.isAlt ? variant.altLabel : variant.baseLabel}</div>
                  </>
                )}
              </div>
            )}
          </div>
          {/* 하단 메타: pill행 + 이름 + desc (5번: 행간 gap 조정) */}
          {has && (
            <div className="slotPrimaryBottom">
              {(weaponType || traits.length>0) && (
                <div className="slotPrimaryPills">
                  {weaponType && (
                    <span
                      className="slotPill slotPillPen"
                      style={{ background:"rgba(255,255,255,0.10)", color:"rgba(255,255,255,0.85)", borderColor:"rgba(255,255,255,0.22)" }}
                    >
                      {weaponType}
                    </span>
                  )}
                  {traits.map(t => {
                    const ts = getTraitStyle(t);
                    return (
                      <span
                        key={t}
                        className="slotPill slotPillTrait"
                        title={TAG_TOOLTIP[t] || t}
                        style={{ background: ts.bg, color: ts.color, borderColor: ts.bg }}
                      >
                        {t}
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="slotNamePrimary">{picked.name_ko || "이름 없음"}</div>
              {picked.desc && <div className="slotDescPrimary">{picked.desc}</div>}
            </div>
          )}
        </>
      )}

      {/* ── 보조/투척 등 ── */}
      {!isStratagem && !isArmor && !isPrimary && (
        <>
          <div className="slotTop">
            <div className="slotTitle">{def.titleKo}</div>
            {has && (
              <button className="slotClearText" onClick={e=>{e.stopPropagation();onClear();}} type="button">장비 해제</button>
            )}
          </div>
          <div className="slotBody">
            {!has && <div className="slotEmpty">미선택</div>}
            {has && (
              <div className="slotPreview">
                {warnBackpack && <div className="stratWarnDot" />}
                {armorTag && <div className="slotBadge">{armorTag}</div>}
                <div className="slotImageWrap">
                  <SlotImg className="slotImage" src={picked.icon} alt={picked.name_ko||picked.id} sheet={picked.sheet} itemId={picked.id} />
                </div>
                {!hideName && (
                  <div className="slotText">
                    {passiveTag && <div className="slotPassive">{passiveTag}</div>}
                    <div className="slotName">{picked.name_ko || "이름 없음"}</div>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ── 스트라타젬 ── */}
      {isStratagem && (
        <div className="slotBody">
          {!has && <div className="slotEmpty">{isPickerActive ? "선택 중..." : ""}</div>}
          {has && (
            <div className="slotPreview">
              {warnBackpack && <div className="stratWarnDot" />}
              <div className="slotImageWrap">
                <SlotImg className="slotImage slotImageStratagem" src={picked.icon} alt={picked.name_ko||picked.id} sheet={picked.sheet} itemId={picked.id} />
              </div>
            </div>
          )}
          {has && (
            <div className="slotStratBtnWrap">
              <button className="slotClearBtn" onClick={e=>{e.stopPropagation();onClear();}} type="button">해제</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

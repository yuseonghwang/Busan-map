/* 부산 장애인 편의시설 지도
 * 서버·DB·유료 지도 없이 파일만으로 도는 앱 — 데이터는 data/facilities.json 에서 읽습니다.
 */
const CONFIG = {
  DATA_URL: "data/facilities.json",
  DATA_JS: "data/facilities.js",          // file:// 로 바로 열 때 쓰는 대체 데이터
  REPORT_EMAIL: "yuseonghwang312@gmail.com", // 제보 받을 메일 (본인 메일로 바꿔도 됩니다)
  GOOGLE_FORM_URL: "",                    // 예: "https://forms.gle/xxxx" — 비워 두면 버튼이 비활성화됩니다
  FAV_KEY: "bfbusan_favs_v1",
};

const state = {
  data: null, meta: null,
  district: "사상구", dong: "전체", type: "all",
  access: new Set(), q: "",
  sort: "default", pos: null, posSource: "",
  tab: "list", favs: new Set(),
  includeSamples: false,
  openId: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtDist(km) {
  if (km == null) return "";
  return km < 1 ? Math.round(km * 1000) + "m" : km.toFixed(1) + "km";
}
function haversine(a, b) {
  const R = 6371, toRad = d => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/* ---------------- 데이터 로드 ---------------- */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}
async function loadData() {
  // 파일로 바로 연 경우(file://)에는 브라우저가 fetch를 막으므로 바로 JS 파일에서 읽습니다.
  if (location.protocol === "file:") {
    await loadScript(CONFIG.DATA_JS);
    if (!window.FACILITIES_DATA) throw new Error("데이터를 불러오지 못했습니다.");
    return window.FACILITIES_DATA;
  }
  try {
    const res = await fetch(CONFIG.DATA_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } catch (e) {
    await loadScript(CONFIG.DATA_JS);
    if (!window.FACILITIES_DATA) throw new Error("데이터를 불러오지 못했습니다.");
    return window.FACILITIES_DATA;
  }
}

/* ---------------- 즐겨찾기 ---------------- */
function loadFavs() {
  try { state.favs = new Set(JSON.parse(localStorage.getItem(CONFIG.FAV_KEY) || "[]")); }
  catch (e) { state.favs = new Set(); }
}
function saveFavs() {
  try { localStorage.setItem(CONFIG.FAV_KEY, JSON.stringify([...state.favs])); } catch (e) {}
}
function toggleFav(id) {
  if (state.favs.has(id)) state.favs.delete(id); else state.favs.add(id);
  saveFavs();
  render();
  if (state.openId === id) renderSheet();
}

/* ---------------- 필터/정렬 ---------------- */
function typeLabel(key) {
  const t = state.meta.types.find(x => x.key === key);
  return t ? t.label : key;
}
function itemHaystack(f) {
  return [f.name, f.subtype, f.address, f.addressNote, f.dong, f.note, f.district].filter(Boolean).join(" ").toLowerCase();
}
function baseFiltered({ ignoreType = false, ignoreAccess = false, ignoreDong = false } = {}) {
  const q = state.q.trim().toLowerCase();
  return state.data.facilities.filter(f => {
    if (f.isSample && !state.includeSamples) return false;
    if (f.district !== state.district) return false;
    if (!ignoreDong && state.dong !== "전체" && (f.dong || "") !== state.dong) return false;
    if (!ignoreType && state.type !== "all" && f.category !== state.type) return false;
    if (!ignoreAccess) for (const k of state.access) if (!f.access || f.access[k] !== true) return false;
    if (q && !itemHaystack(f).includes(q)) return false;
    return true;
  });
}
function currentList() {
  let list = baseFiltered();
  if (state.tab === "fav") list = list.filter(f => state.favs.has(f.id));
  list = list.slice().sort((a, b) => a._i - b._i);
  if (state.sort === "distance" && state.pos) {
    const withD = list.map(f => ({ f, d: (f.lat != null && f.lng != null) ? haversine(state.pos, f) : null }));
    withD.sort((a, b) => {
      if (a.d == null && b.d == null) return a.f._i - b.f._i;
      if (a.d == null) return 1;
      if (b.d == null) return -1;
      return a.d - b.d;
    });
    return withD.map(x => ({ f: x.f, dist: x.d }));
  }
  return list.map(f => ({ f, dist: null }));
}
function dongList() {
  const md = state.meta.dongsByDistrict || {};
  if (md[state.district]) return md[state.district];
  const set = new Set(state.data.facilities.filter(f => f.district === state.district && !f.isSample && f.dong).map(f => f.dong));
  return [...set].sort((a, b) => a.localeCompare(b, "ko"));
}

/* ---------------- 화면 렌더 ---------------- */
function renderDistrictSelect() {
  const sel = $("#district");
  sel.innerHTML = state.meta.districts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
  sel.value = state.district;
}

function renderDongChips() {
  const dongs = dongList();
  const box = $("#dongChips");
  if (!dongs.length) { box.innerHTML = ""; box.hidden = true; return; }
  box.hidden = false;
  const counts = {};
  baseFiltered({ ignoreDong: true }).forEach(f => { counts[f.dong || ""] = (counts[f.dong || ""] || 0) + 1; });
  const total = baseFiltered({ ignoreDong: true }).length;
  box.innerHTML = [`<button type="button" class="chip dong-chip ${state.dong === "전체" ? "active" : ""}" data-dong="전체" aria-pressed="${state.dong === "전체"}">전체 <span class="n">${total}</span></button>`]
    .concat(dongs.map(d => `<button type="button" class="chip dong-chip ${state.dong === d ? "active" : ""}" data-dong="${esc(d)}" aria-pressed="${state.dong === d}">${esc(d)} <span class="n">${counts[d] || 0}</span></button>`)).join("");
}

function renderTypeChips() {
  const box = $("#typeChips");
  const items = baseFiltered({ ignoreType: true });
  const counts = {};
  items.forEach(f => { counts[f.category] = (counts[f.category] || 0) + 1; });
  const html = [`<button type="button" class="chip type-chip ${state.type === "all" ? "active" : ""}" data-type="all" aria-pressed="${state.type === "all"}">전체 유형 <span class="n">${items.length}</span></button>`]
    .concat(state.meta.types.map(t => `<button type="button" class="chip type-chip ${state.type === t.key ? "active" : ""}" data-type="${t.key}" aria-pressed="${state.type === t.key}">${esc(t.label)} <span class="n">${counts[t.key] || 0}</span></button>`)).join("");
  box.innerHTML = html;
}

function renderAccessChips() {
  const box = $("#accessChips");
  const items = baseFiltered({ ignoreAccess: true });
  box.innerHTML = state.meta.accessKeys.map(a => {
    const n = items.filter(f => f.access && f.access[a.key] === true).length;
    const on = state.access.has(a.key);
    return `<button type="button" class="chip access ${on ? "active" : ""}" data-access="${a.key}" aria-pressed="${on}">${esc(a.label)} <span class="n">${n}</span></button>`;
  }).join("");
}

function accessBadges(f) {
  const parts = [];
  const acc = f.access || {};
  for (const a of state.meta.accessKeys) {
    if (acc[a.key] === true) parts.push(`<span class="ab yes">✓ ${esc(a.label)}</span>`);
  }
  if (f.wheelchair === true) parts.push(`<span class="ab wc">♿ 휠체어 출입 확인</span>`);
  for (const k of Object.keys(f.extras || {})) {
    if (f.extras[k] === true && state.meta.extraLabels[k] && !["accessibleDoor"].includes(k)) {
      parts.push(`<span class="ab wc">${esc(state.meta.extraLabels[k])}</span>`);
    }
  }
  return parts.join("");
}

function renderList(list) {
  const box = $("#list");
  const empty = $("#empty");
  if (!list.length) {
    box.innerHTML = "";
    empty.hidden = false;
    let msg = "조건에 맞는 시설이 없어요. 필터를 하나씩 풀어 보세요.";
    let sub = "";
    if (state.tab === "fav" && state.favs.size === 0) { msg = "아직 즐겨찾기한 시설이 없어요."; sub = "목록에서 시설 오른쪽의 ☆를 누르면 이 기기에 저장됩니다."; }
    else if (state.type === "medical") { msg = "조건에 맞는 병원·약국이 없어요."; sub = state.includeSamples ? "" : "필터를 하나씩 풀어 보거나, 위 ⓘ 안내에서 ‘예시 데이터 보기’를 켜 보세요."; }
    empty.innerHTML = `<strong>${esc(msg)}</strong>${esc(sub)}`;
    return;
  }
  empty.hidden = true;
  box.innerHTML = list.map(({ f, dist }) => {
    const fav = state.favs.has(f.id);
    const addrNote = f.addressNote ? ` <span class="muted">(${esc(f.addressNote)})</span>` : "";
    const addr = f.address ? esc(f.address) + addrNote : (f.addressNote ? `<span class="muted">${esc(f.addressNote)}</span>` : "");
    let distHtml = "";
    if (dist != null) distHtml = `<span class="dist">📍 ${fmtDist(dist)} (${esc(state.pos.label)})</span>`;
    else if (f.addressNote) distHtml = `<span class="dist" style="color:#5c6b7d;font-weight:600">📍 ${esc(f.addressNote)}</span>`;
    else if (state.sort === "distance") distHtml = `<span class="dist" style="color:#5c6b7d;font-weight:600">위치 정보 없음</span>`;
    const badges = accessBadges(f);
    return `<article class="card" data-id="${esc(f.id)}" tabindex="0" role="button" aria-label="${esc(f.name)} 상세 보기">
      <div class="card-top">
        <h3>${esc(f.name)}${f.isSample ? ' <span class="tag sample">예시 데이터</span>' : ""}</h3>
        <button type="button" class="fav" data-fav="${esc(f.id)}" aria-pressed="${fav}" aria-label="${esc(f.name)} 즐겨찾기 ${fav ? "해제" : "추가"}">${fav ? "★" : "☆"}</button>
      </div>
      <div class="tags">
        <span class="tag">${esc(typeLabel(f.category))}</span>
        ${f.subtype ? `<span class="tag sub">${esc(f.subtype)}</span>` : ""}
        ${f.dong ? `<span class="tag dong">${esc(f.dong)}</span>` : ""}
      </div>
      ${addr ? `<p class="addr">${addr}</p>` : ""}
      ${badges ? `<div class="badges">${badges}</div>` : ""}
      <div class="card-foot">${distHtml}<span class="src">${esc(sourceShort(f))}</span></div>
    </article>`;
  }).join("");
}

function sourceShort(f) {
  const m = {
    sscil: "사상구장애인자립생활센터 조사자료",
    tour: "부산광역시 관광지 편의시설 업소",
    ssis: "한국사회보장정보원 편의시설",
    culture: "한국문화정보원 문화관광지",
    station: "부산교통공사 역사 편의시설",
    welfare: "부산시 장애인주간이용시설",
    pub: "공공기관 공식 안내·지도 확인",
    sample: "예시 데이터",
  };
  return m[f.sourceId] || "";
}

function renderBanner() {
  const el = $("#dataBanner");
  const nReal = state.data.facilities.filter(f => f.district === state.district && !f.isSample).length;
  const bits = [`<b>${esc(state.district)} 실제 공개데이터 ${nReal}곳</b> · 출처: 사상구장애인자립생활센터, 공공데이터포털(한국사회보장정보원·부산광역시·한국문화정보원·부산교통공사)`];
  if (state.includeSamples) bits.push(` <b style="color:#7a5200">예시 데이터 ${state.data.facilities.filter(f => f.isSample).length}건 포함됨</b>`);
  bits.push(` <button type="button" id="bannerInfo">출처·주의사항 보기</button>`);
  el.innerHTML = bits.join(" ·");
}

function render() {
  if (!state.data) return;
  const meta = state.meta;
  // 헤더 부제
  const listAll = state.data.facilities.filter(f => f.district === state.district && (state.includeSamples || !f.isSample));
  $("#subtitle").textContent = `${state.district}${state.access.size ? " · 편의시설 " + state.access.size + "개 조건" : ""} · ${listAll.length}곳`;
  renderDistrictSelect();
  const hint = $("#districtHint");
  hint.textContent = "";
  hint.onclick = null;
  const qq = state.q.trim().toLowerCase();
  if (qq) {
    // 지금 고른 구·군에 없어도 다른 구·군에 검색 결과가 있으면 바꿔 볼 수 있게 알려 줍니다.
    const others = {};
    state.data.facilities.forEach(f => {
      if (f.isSample || f.district === state.district) return;
      if (itemHaystack(f).includes(qq)) others[f.district] = (others[f.district] || 0) + 1;
    });
    const ranked = Object.entries(others).sort((a, b) => b[1] - a[1]);
    const curCount = listAll.filter(f => itemHaystack(f).includes(qq)).length;
    if (ranked.length && (curCount === 0 || ranked[0][1] > curCount)) {
      const [d, n] = ranked[0];
      hint.innerHTML = `<button type="button" class="hint-btn" data-goto-district="${esc(d)}">${esc(d)} ${n}곳 보기 →</button>`;
      hint.onclick = e => {
        const b = e.target.closest("[data-goto-district]");
        if (!b) return;
        state.district = b.dataset.gotoDistrict;
        state.dong = "전체";
        render();
      };
    }
  }
  renderDongChips();
  renderTypeChips();
  renderAccessChips();
  renderBanner();

  const list = currentList();
  $("#countLabel").textContent = state.tab === "fav" ? `즐겨찾기 ${list.length}곳` : `${list.length}곳`;
  $("#btnSort").setAttribute("aria-pressed", state.sort === "distance" ? "true" : "false");
  const base = $("#baseLabel");
  if (state.sort === "distance" && state.pos) base.textContent = `기준: ${state.pos.label}`;
  else base.textContent = "";

  $$(".nav-btn").forEach(b => { const on = b.dataset.tab === state.tab; b.classList.toggle("active", on); b.setAttribute("aria-pressed", on); });
  $("#favCount").textContent = state.favs.size;
  renderList(list);
}

/* ---------------- 상세 시트 ---------------- */
function srcLink(f) {
  const s = (state.meta.sources || []).find(x => x.id === f.sourceId);
  if (!s) return "";
  return `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`;
}
/* 보유 여부가 실제로 확인된(있음/없음) 항목과 아직 확인되지 않은 항목을 나눕니다.
 * 확인된 항목만 배지로 보여 주고, 미확인 항목은 한 줄 요약으로만 표시합니다. */
function facilityFacts(f) {
  const meta = state.meta;
  const yes = [], no = [], unknown = [];
  for (const a of meta.accessKeys) {
    const v = f.access ? f.access[a.key] : null;
    if (v === true) yes.push(a.label);
    else if (v === false) no.push(a.label);
    else unknown.push(a.label);
  }
  if (f.wheelchair === true) yes.push("♿ 휠체어 출입");
  else if (f.wheelchair === false) no.push("♿ 휠체어 출입");
  else unknown.push("휠체어 출입");
  const ex = f.extras || {};
  for (const k of Object.keys(ex)) {
    if (!meta.extraLabels[k]) continue;
    if (ex[k] === true) yes.push(meta.extraLabels[k]);
    else if (ex[k] === false) no.push(meta.extraLabels[k]);
    else unknown.push(meta.extraLabels[k]);
  }
  return { yes, no, unknown };
}

function sheetHtml(f) {
  const meta = state.meta;
  const fav = state.favs.has(f.id);
  const hasCoord = f.lat != null && f.lng != null;
  const nameEnc = encodeURIComponent(f.name);
  const mapUrl = hasCoord ? `https://map.kakao.com/link/map/${nameEnc},${f.lat},${f.lng}` : `https://map.kakao.com/link/search/${nameEnc}`;
  const toUrl = hasCoord ? `https://map.kakao.com/link/to/${nameEnc},${f.lat},${f.lng}` : `https://map.kakao.com/link/search/${encodeURIComponent(f.name + " " + (f.address || ""))}`;
  const tel = (f.phone || "").replace(/[^0-9+]/g, "");
  const distK = (state.sort === "distance" && state.pos && hasCoord) ? fmtDist(haversine(state.pos, f)) + ` (${state.pos.label} 기준)` : null;

  const facts = facilityFacts(f);
  const factItems = [
    ...facts.yes.map(label => `<div class="acc-item yes"><span>${esc(label)}</span><span class="st">✓ 있음</span></div>`),
    ...facts.no.map(label => `<div class="acc-item no"><span>${esc(label)}</span><span class="st">✕ 없음</span></div>`),
  ].join("");
  const factsHtml = `<div class="sec"><h4>편의시설 정보 <span class="h4-sub">✓ 있음 · ✕ 없음</span></h4>
      ${factItems ? `<div class="acc-grid">${factItems}</div>` : `<p class="acc-none">공개 자료에 보유 여부가 확인된 편의시설 항목이 없어요. 방문 전에 전화로 확인해 주세요.</p>`}
      ${facts.unknown.length ? `<p class="acc-unknown"><b>미확인 항목</b> ${facts.unknown.map(esc).join(" · ")}</p>` : ""}
    </div>`;

  const photoCaption = `사상구장애인자립생활센터 편의시설조사 자료집${f.booklet ? ` ${f.booklet.no}번 · p.${f.booklet.page}` : ""} 사진`;
  const photoHtml = f.photo ? `<figure class="photo">
      <button type="button" class="photo-btn" id="shPhotoBtn" aria-label="${esc(f.name)} 자료집 사진 크게 보기">
        <img src="${esc(f.photo)}" width="${f.photoW || 900}" height="${f.photoH || 509}" alt="${esc(f.name)} 자료집 페이지 사진 (가게 사진·메뉴·편의시설 안내)" decoding="async">
        <span class="photo-zoom" aria-hidden="true">🔍 크게 보기</span>
      </button>
      <figcaption>${esc(photoCaption)} · 탭하면 크게 보기</figcaption>
    </figure>` : "";

  const kv = [];
  if (f.address) kv.push(["주소", esc(f.address) + (f.addressNote ? `<br><span style="color:#5c6b7d">${esc(f.addressNote)}</span>` : "")]);
  else if (f.addressNote) kv.push(["위치", esc(f.addressNote)]);
  if (f.tourLocation && f.tourLocation !== f.addressNote) kv.push(["위치 안내(관광지 자료)", esc(f.tourLocation)]);
  if (f.phone) kv.push(["전화", `<a href="tel:${esc(tel)}" style="color:#124b9a;font-weight:700">${esc(f.phone)}</a>`]);
  if (f.hours) kv.push(["운영시간", esc(f.hours)]);
  if (f.closed) kv.push(["휴무", esc(f.closed)]);
  if (f.mainMenu) kv.push(["주메뉴", esc(f.mainMenu)]);
  if (f.tables) kv.push(["테이블 수", esc(f.tables)]);
  if (f.line) kv.push(["노선", esc(f.line)]);
  if (f.dataDate) kv.push(["조사 기준일", esc(f.dataDate)]);
  if (f.gu) kv.push(["구분", esc(f.gu)]);
  if (distK) kv.push(["거리", esc(distK)]);
  if (f.capacity) kv.push(["정원", esc(f.capacity) + "명"]);
  if (f.operator) kv.push(["운영자", esc(f.operator)]);
  if (f.installed) kv.push(["설치일", esc(f.installed)]);
  if (f.homepage) kv.push(["홈페이지", `<a href="${esc(/^https?:/.test(f.homepage) ? f.homepage : "http://" + f.homepage)}" target="_blank" rel="noopener" style="color:#124b9a">${esc(f.homepage)}</a>`]);

  let stationHtml = "";
  if (f.station && f.station.counts) {
    stationHtml = `<div class="sec"><h4>역사 편의시설 설치 개수 (${esc(f.station.line)})</h4><div class="counts">` +
      Object.entries(f.station.counts).map(([k, v]) => `<div><span>${esc(k)}</span><b>${v}</b></div>`).join("") + `</div></div>`;
  }

  let noteHtml = f.note ? `<div class="sec"><h4>${esc(f.noteLabel || "설명")}</h4><div class="note">${esc(f.note)}</div></div>` : "";
  if (!f.note && f.sourceId === "ssis" && !Array.isArray(f.bfItems)) {
    noteHtml = `<div class="sec"><h4>안내</h4><div class="note">이 시설은 공공데이터포털 목록 정보만 있어요. 편의시설 설치 여부는 아직 확인되지 않았어요. 방문 전에 전화로 확인해 주세요.</div></div>`;
  }

  // 한국사회보장정보원 기구표목록(설치된 항목만 나열) — 확인된 항목은 배지, 나머지는 한 줄 요약
  const bfAll = meta.bfAllItems || [];
  let bfHtml = "";
  if (Array.isArray(f.bfItems)) {
    const got = new Set(f.bfItems);
    const rest = bfAll.filter(x => !got.has(x));
    bfHtml = `<div class="sec"><h4>공공데이터 설치 확인 항목 <span class="h4-sub">✓ 설치 확인</span></h4>
      ${f.bfItems.length ? `<div class="badges">${f.bfItems.map(x => `<span class="ab yes">✓ ${esc(x)}</span>`).join("")}</div>` : `<p class="acc-none">확인된 설치 항목이 없어요.</p>`}
      ${rest.length ? `<p class="acc-unknown"><b>미확인 항목</b> ${rest.map(esc).join(" · ")}</p>` : ""}
      <p style="margin-top:6px;font-size:13px;color:#5c6b7d">한국사회보장정보원 기구표목록에 설치된 항목만 나와 있어요. 목록에 없는 항목은 ‘없음’이 아니라 아직 확인되지 않은 것이에요.</p></div>`;
  }

  const bookletHtml = f.booklet ? `<div class="sec"><h4>자료집 조사표 아이콘 (참고용)</h4><div class="note"><span class="lbl">사상구장애인자립생활센터 조사 자료집 ${f.booklet.no}번 (p.${f.booklet.page})</span>
    <div class="badges">
      <span class="ab ${f.booklet.icons.wheelchair === "O" ? "yes" : "no"}">휠체어 아이콘 ${f.booklet.icons.wheelchair === "O" ? "O" : "✕"}</span>
      <span class="ab ${f.booklet.icons.ramp === "O" ? "yes" : "no"}">경사로 아이콘 ${f.booklet.icons.ramp === "O" ? "O" : "✕"}</span>
    </div>
    <p style="margin-top:6px;font-size:13px;color:#5c6b7d">자료집 아이콘은 같은 페이지 설명 문구와 다를 수 있어(예: 설명에는 ‘경사로 있음’인데 아이콘 ✕) 참고용으로만 두었습니다. 위 ‘편의시설 정보’는 설명 문구에서 확인되는 항목만 반영했어요.</p></div></div>` : "";

  return `
    <h2 id="shName">${esc(f.name)}</h2>
    <div class="tags">
      <span class="tag">${esc(typeLabel(f.category))}</span>
      ${f.subtype ? `<span class="tag sub">${esc(f.subtype)}</span>` : ""}
      ${f.dong ? `<span class="tag dong">${esc(f.dong)}</span>` : `<span class="tag dong">${esc(f.district)}</span>`}
      ${f.isSample ? `<span class="tag sample">예시 데이터</span>` : ""}
    </div>
    ${f.isSample ? `<div class="sample-warn">⚠️ 이 항목은 화면 구성을 위한 <b>예시 데이터</b>이며 실제 시설이 아닙니다.</div>` : ""}
    ${photoHtml}
    <div class="actions">
      ${f.phone
        ? `<a class="act primary" href="tel:${esc(tel)}"><span class="ico" aria-hidden="true">📞</span>전화 걸기</a>`
        : `<button type="button" class="act" disabled style="opacity:.45"><span class="ico" aria-hidden="true">📞</span>전화번호 없음</button>`}
      <a class="act" href="${esc(mapUrl)}" target="_blank" rel="noopener"><span class="ico" aria-hidden="true">🗺️</span>카카오맵</a>
      <a class="act" href="${esc(toUrl)}" target="_blank" rel="noopener"><span class="ico" aria-hidden="true">🧭</span>길찾기</a>
    </div>
    ${!hasCoord ? `<p style="font-size:12.5px;color:#5c6b7d;margin-top:6px">이 시설은 공개 자료에 좌표가 없어 카카오맵 ‘이름 검색’으로 열립니다.</p>` : ""}
    ${kv.length ? `<div class="sec"><h4>기본 정보</h4><dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl></div>` : ""}
    ${factsHtml}
    ${bfHtml}
    ${stationHtml}
    ${noteHtml}
    ${bookletHtml}
    <div class="sec"><h4>출처</h4><p class="source">${esc(f.sourceDetail || "")}<br>${srcLink(f)}${f.coordSource ? `<br>좌표: ${esc(f.coordSource)}` : ""}</p></div>
    <div class="sheet-actions">
      <button type="button" class="btn ${fav ? "" : "primary"}" id="shFav" data-fav="${esc(f.id)}" aria-pressed="${fav}">${fav ? "★ 즐겨찾기 해제" : "☆ 즐겨찾기 저장"}</button>
      <button type="button" class="btn" id="shReport">✏️ 정보 수정 제보</button>
    </div>`;
}

function openSheet(id) {
  const f = state.data.facilities.find(x => x.id === id);
  if (!f) return;
  state.openId = id;
  renderSheet(f);
  $("#sheet").hidden = false;
  $("#sheetBackdrop").hidden = false;
  document.body.style.overflow = "hidden";
  $("#sheet").scrollTop = 0;
  $("#shClose").focus({ preventScroll: true });
}
function renderSheet() {
  const f = state.data.facilities.find(x => x.id === state.openId);
  if (!f) return;
  $("#shBody").innerHTML = sheetHtml(f);
  const rep = $("#shReport");
  if (rep) rep.addEventListener("click", () => openReport(f));
  const photoBtn = $("#shPhotoBtn");
  if (photoBtn) photoBtn.addEventListener("click", () => openLightbox(f));
}

/* ---------------- 자료집 사진 크게 보기 ---------------- */
function openLightbox(f) {
  if (!f.photo) return;
  const lb = $("#lightbox");
  const img = $("#lightboxImg");
  img.src = f.photo;
  img.alt = f.name + " 자료집 페이지 사진";
  $("#lightboxCap").textContent = `사상구장애인자립생활센터 편의시설조사 자료집${f.booklet ? ` ${f.booklet.no}번 · p.${f.booklet.page}` : ""} 사진 · 바깥을 탭하면 닫혀요`;
  lb.hidden = false;
  $("#lightboxClose").focus({ preventScroll: true });
}
function closeLightbox() {
  const lb = $("#lightbox");
  if (lb.hidden) return;
  lb.hidden = true;
  $("#lightboxImg").removeAttribute("src");
  if (state.openId) $("#shClose").focus({ preventScroll: true });
}
function closeSheet() {
  state.openId = null;
  $("#sheet").hidden = true;
  if ($("#modal").hidden) { $("#sheetBackdrop").hidden = true; $("#modalBackdrop").hidden = true; document.body.style.overflow = ""; }
}

/* ---------------- 모달 (안내·제보) ---------------- */
function openModal(title, html) {
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = html;
  $("#modal").hidden = false;
  $("#modalBackdrop").hidden = false;
  document.body.style.overflow = "hidden";
  $("#modal").scrollTop = 0;
  $("#modalClose").focus({ preventScroll: true });
}
function closeModal() {
  $("#modal").hidden = true;
  if ($("#sheet").hidden) { $("#modalBackdrop").hidden = true; $("#sheetBackdrop").hidden = true; document.body.style.overflow = ""; }
}
function openInfo() {
  const meta = state.meta;
  const all = state.data.facilities.filter(f => !f.isSample);
  const sasang = all.filter(f => f.district === "사상구");
  const others = all.filter(f => f.district !== "사상구");
  const countBy = (list, key) => { const c = {}; list.forEach(f => { const v = f[key] || ""; c[v] = (c[v] || 0) + 1; }); return c; };
  const cnt = countBy(sasang, "category");
  const ocnt = countBy(others, "category");
  const scnt = countBy(sasang, "sourceId");
  const src = meta.sources.map(s => `<li><b>${esc(s.publisher)}</b> — ${esc(s.title)}<br><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a><br><span style="color:#5c6b7d;font-size:13px">${esc(s.date)} · ${esc(s.license)}</span></li>`).join("");
  const html = `
    <p>로그인·서버·유료 지도 없이 <b>파일만으로</b> 도는 앱이에요. 검색·즐겨찾기는 이 기기에서 처리되고, 즐겨찾기는 이 기기의 브라우저에 저장돼요.</p>
    <h3>담긴 데이터</h3>
    <ul>
      <li><b>사상구 ${sasang.length.toLocaleString("ko-KR")}곳</b> — 음식점·카페 ${(cnt.food || 0).toLocaleString("ko-KR")} / 관공서·복지 ${(cnt.welfare || 0).toLocaleString("ko-KR")} / 병원·약국 ${(cnt.medical || 0).toLocaleString("ko-KR")} / 생활 편의 ${(cnt.living || 0).toLocaleString("ko-KR")} / 문화·공원 ${(cnt.culture || 0).toLocaleString("ko-KR")} / 교통(지하철역) ${(cnt.transport || 0).toLocaleString("ko-KR")}
        <br><span style="color:#5c6b7d;font-size:13px">사상구장애인자립생활센터 조사자료 ${scnt.sscil || 0} · 부산광역시 관광지 편의시설 업소 ${scnt.tour || 0} · 한국사회보장정보원 상세 ${scnt.ssis || 0} · 문화·공원 ${scnt.culture || 0} · 도시철도역 ${scnt.station || 0} · 장애인주간이용시설 ${scnt.welfare || 0} (이름·주소가 겹치는 곳은 합쳤어요)</span></li>
      <li><b>부산 다른 구·군 ${others.length.toLocaleString("ko-KR")}곳</b> — 음식점·카페 ${(ocnt.food || 0).toLocaleString("ko-KR")} / 생활 편의 ${(ocnt.living || 0).toLocaleString("ko-KR")} / 관공서·복지 ${(ocnt.welfare || 0).toLocaleString("ko-KR")} / 문화·공원 ${(ocnt.culture || 0).toLocaleString("ko-KR")} / 병원·약국 ${(ocnt.medical || 0).toLocaleString("ko-KR")} — 위 ‘지역(구·군)’에서 골라 볼 수 있어요</li>
      <li>예시 데이터 ${state.data.facilities.filter(f => f.isSample).length}건(병원·약국)은 기본 숨김</li>
    </ul>
    <h3>출처</h3>
    <ul>${src}</ul>
    <h3>꼭 알아 두세요</h3>
    <ul>${meta.dataNotes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>
    <label class="toggle-row"><input type="checkbox" id="chkSamples" ${state.includeSamples ? "checked" : ""}><span><b>예시 데이터 보기</b> (병원·약국 예시 2건, 실제 시설 아님)</span></label>
  `;
  openModal("데이터 출처와 안내", html);
  const chk = $("#chkSamples");
  if (chk) chk.addEventListener("change", () => { state.includeSamples = chk.checked; render(); });
}

function reportText(f) {
  return [
    "[시설 정보 수정 제보]",
    `시설명: ${f.name}`,
    `주소: ${f.address || "(주소 없음)"}`,
    `구분: ${typeLabel(f.category)}${f.subtype ? " / " + f.subtype : ""} (${f.district}${f.dong ? " " + f.dong : ""})`,
    `출처: ${f.sourceDetail || ""}`,
    "",
    "수정할 내용:",
    "- ",
    "",
    "(예: 경사로가 새로 생겼어요 / 전화번호가 바뀌었어요 / 영업시간이 달라요)",
  ].join("\n");
}
function openReport(f) {
  const text = reportText(f);
  const mail = `mailto:${CONFIG.REPORT_EMAIL}?subject=${encodeURIComponent("[편의시설 제보] " + f.name)}&body=${encodeURIComponent(text)}`;
  const form = CONFIG.GOOGLE_FORM_URL;
  const html = `
    <p>이 앱은 서버가 없어서 제보가 자동으로 저장되지 않아요. 아래 내용을 복사해 <b>메일</b>${form ? "이나 <b>구글 설문</b>" : ""}으로 보내 주세요.</p>
    <textarea id="reportText" readonly>${esc(text)}</textarea>
    <div class="modal-actions">
      <a class="btn primary" style="text-align:center;text-decoration:none;display:flex;align-items:center;justify-content:center" href="${esc(mail)}">📧 메일로 보내기 (${esc(CONFIG.REPORT_EMAIL)})</a>
      <button type="button" class="btn" id="btnCopyReport">📋 내용 복사</button>
      ${form
        ? `<a class="btn" style="text-align:center;text-decoration:none;display:flex;align-items:center;justify-content:center" href="${esc(form)}" target="_blank" rel="noopener">📝 구글 설문으로 제보</a>`
        : `<button type="button" class="btn" disabled title="js/app.js 맨 위 CONFIG.GOOGLE_FORM_URL에 설문 주소를 넣으면 켜집니다">📝 구글 설문 (주소 미설정)</button>`}
    </div>
    <p style="font-size:12.5px;color:#5c6b7d;margin-top:10px">제보 받을 메일과 설문 주소는 <code>js/app.js</code> 맨 위 <code>CONFIG</code>에서 바꿀 수 있어요.</p>`;
  openModal("정보 수정 제보", html);
  const btn = $("#btnCopyReport");
  if (btn) btn.addEventListener("click", async () => {
    const ta = $("#reportText");
    try { await navigator.clipboard.writeText(ta.value); showToast("제보 내용을 복사했어요"); }
    catch (e) { ta.select(); document.execCommand("copy"); showToast("제보 내용을 복사했어요"); }
  });
}

let toastTimer = null;
function showToast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
}

/* ---------------- 거리순 ---------------- */
function toggleSort() {
  if (state.sort === "distance") {
    state.sort = "default"; state.pos = null; state.posSource = "";
    render();
    return;
  }
  state.sort = "distance";
  if (state.pos) { render(); return; }
  const dc = state.meta.defaultCenter;
  state.pos = { lat: dc.lat, lng: dc.lng, label: dc.label };
  state.posSource = "default";
  render();
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      p => {
        state.pos = { lat: p.coords.latitude, lng: p.coords.longitude, label: "내 위치" };
        state.posSource = "gps";
        render();
        showToast("내 위치 기준으로 정렬했어요");
      },
      () => { showToast("위치 권한이 없어 감전동 기준으로 정렬했어요"); },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 300000 }
    );
  }
}

/* ---------------- 이벤트 ---------------- */
function bind() {
  $("#district").addEventListener("change", e => {
    state.district = e.target.value; state.dong = "전체"; state.type = "all";
    render();
  });
  $("#q").addEventListener("input", e => {
    state.q = e.target.value;
    $("#btnClear").hidden = !state.q;
    render();
  });
  $("#btnClear").addEventListener("click", () => { state.q = ""; $("#q").value = ""; $("#btnClear").hidden = true; render(); $("#q").focus(); });

  document.addEventListener("click", e => {
    const dongBtn = e.target.closest(".dong-chip");
    if (dongBtn) { state.dong = dongBtn.dataset.dong; render(); return; }
    const typeBtn = e.target.closest(".type-chip");
    if (typeBtn) { state.type = typeBtn.dataset.type; render(); return; }
    const accBtn = e.target.closest(".chip.access");
    if (accBtn) {
      const k = accBtn.dataset.access;
      if (state.access.has(k)) state.access.delete(k); else state.access.add(k);
      render(); return;
    }
    const favBtn = e.target.closest("[data-fav]");
    if (favBtn) { e.stopPropagation(); toggleFav(favBtn.dataset.fav); showToast(state.favs.has(favBtn.dataset.fav) ? "즐겨찾기에 저장했어요" : "즐겨찾기에서 뺐어요"); return; }
    const card = e.target.closest(".card");
    if (card) { openSheet(card.dataset.id); return; }
    const tabBtn = e.target.closest(".nav-btn");
    if (tabBtn) { state.tab = tabBtn.dataset.tab; render(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    if (e.target.id === "bannerInfo") { openInfo(); return; }
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.classList && e.target.classList.contains("card")) { openSheet(e.target.dataset.id); }
    if (e.key === "Escape") { if (!$("#lightbox").hidden) closeLightbox(); else if (!$("#modal").hidden) closeModal(); else if (!$("#sheet").hidden) closeSheet(); }
  });
  $("#lightbox").addEventListener("click", e => { if (e.target.id !== "lightboxImg") closeLightbox(); });
  $("#lightboxClose").addEventListener("click", closeLightbox);
  $("#btnSort").addEventListener("click", toggleSort);
  $("#btnInfo").addEventListener("click", openInfo);
  $("#shClose").addEventListener("click", closeSheet);
  $("#sheetBackdrop").addEventListener("click", closeSheet);
  $("#modalClose").addEventListener("click", closeModal);
  $("#modalBackdrop").addEventListener("click", closeModal);
}

/* ---------------- 시작 ---------------- */
async function main() {
  loadFavs();
  try {
    state.data = await loadData();
  } catch (e) {
    $("#list").innerHTML = `<div class="empty"><strong>데이터를 불러오지 못했어요</strong>data 폴더가 index.html과 같은 위치에 있는지 확인해 주세요.</div>`;
    return;
  }
  state.meta = state.data.meta;
  state.district = state.meta.defaultDistrict || "사상구";
  state.data.facilities.forEach((f, i) => { f._i = i; });
  bind();
  render();

  // 서비스워커(오프라인 캐시) — http/https 로 열었을 때만
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}
main();

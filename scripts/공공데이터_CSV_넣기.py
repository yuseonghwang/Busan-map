#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""공공데이터포털 CSV/XLSX → data/facilities.json 변환 스크립트 (부산 장애인 편의시설 지도) (PyPI 추가 설치 없이 표준 라이브러리만 사용)

예시)
  # 1) 공공데이터포털에서 받은 CSV를 그대로 넣기 (기존 데이터에 합침)
  python scripts/공공데이터_CSV_넣기.py "부산광역시_사상구_편의시설.csv" --source "부산광역시 사상구 편의시설" --source-url "https://www.data.go.kr/..." --district 사상구 --type food

  # 2) 기존 데이터를 지우고 이 파일 하나로 교체
  python scripts/공공데이터_CSV_넣기.py "무장애_식당.xlsx" --replace --source "휠부산 자료"

  # 3) 컬럼 이름이 특이하면 직접 지정
  python scripts/공공데이터_CSV_넣기.py "내파일.csv" --map "name=업체명,address=소재지,phone=전화,toilet=장애인화장실유무,lat=Y좌표,lng=X좌표"

지원 컬럼(한글/영문 별칭 자동 인식, 대소문자·공백 무시):
  name(시설명·상호·업소명), category(시설유형·분류·업종), subtype(세부유형), district(구군), dong(동·법정동),
  address(소재지·도로명주소·주소), addressNote(지번주소·위치), phone(전화번호·연락처), hours(운영시간·개방시간),
  closed(휴무·휴진일), lat(위도), lng(경도), ramp(경사로), elevator(엘리베이터·승강기), toilet(장애인화장실),
  parking(장애인주차장), groundFloor(1층·단차없음), wheelchair(휠체어), note(설명·비고), source(출처)

값 해석: Y/1/있음/가능/O → 있음(true), N/0/없음/불가/X → 없음(false), 빈칸 → 정보 없음(null)
"""
import argparse, csv, io, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.normpath(os.path.join(HERE, "..", "data", "facilities.json"))

ALIASES = {
    "name": ["시설명", "상호", "업소명", "명칭", "사업장명", "병원명", "약국명", "name", "시설명칭"],
    "category": ["시설유형", "유형", "분류", "카테고리", "업종", "category", "시설분류", "분류체계"],
    "subtype": ["세부유형", "세부분류", "업태", "세부업종", "subtype"],
    "district": ["구군", "구군명", "시군구", "시군구명", "시군구 명칭", "자치구", "district"],
    "dong": ["동", "동명", "법정동", "법정읍면동명칭", "읍면동", "행정동", "dong"],
    "address": ["도로명주소", "소재지", "주소", "소재지(도로명)", "도로명", "address", "시설주소", "위치"],
    "addressNote": ["지번주소", "상세주소", "addressnote"],
    "phone": ["전화번호", "연락처", "소전화", "전화", "phone", "tel"],
    "hours": ["운영시간", "개방시간", "진료시간", "이용시간", "hours"],
    "closed": ["휴무", "휴무일", "휴진일", "closed"],
    "lat": ["위도", "wgs84 위도", "lat", "latitude", "y좌표", "y"],
    "lng": ["경도", "wgs84 경도", "lng", "lon", "longitude", "x좌표", "x"],
    "ramp": ["경사로", "경사로 유무", "경사로유무", "ramp"],
    "elevator": ["엘리베이터", "승강기", "엘리베이터 유무", "elevator"],
    "toilet": ["장애인화장실", "장애인 화장실", "장애인 화장실 유무", "장애인화장실유무", "장애인용 화장실", "장애인용화장실", "toilet"],
    "parking": ["장애인주차장", "장애인 주차장", "장애인 전용 주차장", "장애인 전용 주차장 여부", "장애인주차장유무", "parking"],
    "groundFloor": ["1층", "1층/단차없음", "단차없음", "단차 없음", "1층여부", "groundfloor"],
    "wheelchair": ["휠체어", "휠체어 출입", "휠체어출입", "wheelchair"],
    "note": ["설명", "비고", "메모", "note"],
    "source": ["출처", "source"],
}
CATEGORY_MAP = [
    ("food", ["음식점", "카페", "식당", "분식", "휴게음식", "일반음식", "제과", "커피"]),
    ("welfare", ["복지", "관공서", "행정", "주민센터", "주민자치", "공공기관", "보건소", "복지관", "주간"]),
    ("culture", ["문화", "공원", "전시", "공연", "관광", "도서관", "박물관", "체육", "레저"]),
    ("transport", ["교통", "지하철", "역사", "도시철도", "역", "버스", "터미널"]),
    ("medical", ["병원", "약국", "의원", "보건", "의료"]),
    ("living", ["생활", "주차장", "화장실", "목욕", "시장", "마트", "숙박", "소매"]),
]
TRUE_SET = {"y", "yes", "1", "true", "o", "○", "◯", "예", "있음", "유", "가능", "설치", "가능함"}
FALSE_SET = {"n", "no", "0", "false", "x", "×", "✕", "아니오", "없음", "무", "불가", "불가능", "미설치"}


def norm(s):
    return re.sub(r"[\s_\-\(\)]+", "", str(s or "")).lower()


def parse_bool(v):
    if v is None:
        return None
    s = str(v).strip()
    if s == "" or s in ("-", "정보없음", "정보 없음", "null", "None"):
        return None
    k = s.lower()
    if k in TRUE_SET or s in TRUE_SET:
        return True
    if k in FALSE_SET or s in FALSE_SET:
        return False
    return None


def norm_category(v):
    s = str(v or "").strip()
    if not s:
        return None
    if s in ("food", "welfare", "culture", "transport", "medical", "living"):
        return s
    for key, words in CATEGORY_MAP:
        if any(w in s for w in words):
            return key
    return None


def read_rows(path, sheet=None):
    ext = os.path.splitext(path)[1].lower()
    if ext in (".xlsx", ".xlsm"):
        try:
            from openpyxl import load_workbook
        except ImportError:
            sys.exit("XLSX를 읽으려면 openpyxl 이 필요합니다: pip install openpyxl  (또는 엑셀에서 CSV로 저장해 주세요)")
        wb = load_workbook(path, read_only=True, data_only=True)
        ws = wb[sheet] if sheet else wb.worksheets[0]
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return []
        header = [str(h).strip() if h is not None else "" for h in rows[0]]
        return [dict(zip(header, ["" if c is None else c for c in r])) for r in rows[1:] if any(c not in (None, "") for c in r)]
    raw = open(path, "rb").read()
    for enc in ("utf-8-sig", "utf-8", "cp949", "euc-kr"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        sys.exit("파일 인코딩을 알 수 없습니다. CSV를 UTF-8로 저장해 주세요.")
    # 구분자가 쉼표가 아닐 수도 있어 자동 감지
    sample = text[:4096]
    delim = ","
    if sample.count("\t") > sample.count(","):
        delim = "\t"
    elif sample.count(";") > sample.count(",") and ";" in sample:
        delim = ";"
    return list(csv.DictReader(io.StringIO(text), delimiter=delim))


def build_column_map(header, overrides):
    """헤더 목록을 보고 우리 필드 → 실제 컬럼명 매핑을 만든다."""
    colmap = {}
    for field, vals in overrides.items():
        if vals in header:
            colmap[field] = vals
    for field, names in ALIASES.items():
        if field in colmap:
            continue
        alias_norm = [norm(n) for n in names]
        for h in header:
            if h is None:
                continue
            if norm(h) in alias_norm:
                colmap[field] = h
                break
    return colmap


def to_float(v):
    try:
        s = str(v).strip().replace(",", "")
        if s in ("", "None", "-"):
            return None
        f = float(s)
        return f if -180 <= f <= 180 else None
    except Exception:
        return None


def convert(rows, args):
    if not rows:
        return []
    header = list(rows[0].keys())
    overrides = {}
    if args.map:
        for pair in args.map.split(","):
            if "=" in pair:
                k, v = pair.split("=", 1)
                overrides[k.strip()] = v.strip()
    cm = build_column_map(header, overrides)
    if "name" not in cm:
        sys.exit(f"시설명에 해당하는 컬럼을 찾지 못했습니다. 헤더: {header[:15]} ...  --map \"name=컬럼명\" 으로 지정해 주세요.")
    missing = [k for k in ("address", "lat", "lng") if k not in cm]
    if missing:
        print(f"[참고] 자동 인식 못 한 컬럼: {missing} (빈 값으로 저장됩니다)")
    out = []
    for i, r in enumerate(rows, 1):
        def g(field):
            return (r.get(cm[field]) if field in cm else "") or ""
        name = str(g("name")).strip()
        if not name:
            continue
        district = (args.district or str(g("district")).strip() or "사상구")
        dong = str(g("dong")).strip() or None
        cat = norm_category(g("category")) or args.type or "food"
        pre = args.id_prefix
        rec = {
            "id": f"{pre}-{i}",
            "name": name,
            "category": cat,
            "subtype": str(g("subtype")).strip(),
            "district": district,
            "dong": dong,
            "address": str(g("address")).strip(),
            "addressNote": str(g("addressNote")).strip(),
            "phone": str(g("phone")).strip(),
            "hours": str(g("hours")).strip(),
            "closed": str(g("closed")).strip(),
            "lat": to_float(g("lat")),
            "lng": to_float(g("lng")),
            "coordSource": args.coord_source if to_float(g("lat")) is not None else None,
            "access": {
                "ramp": parse_bool(g("ramp")),
                "elevator": parse_bool(g("elevator")),
                "toilet": parse_bool(g("toilet")),
                "parking": parse_bool(g("parking")),
                "groundFloor": parse_bool(g("groundFloor")),
                "seatedTable": parse_bool(g("seatedTable")),
            },
            "wheelchair": parse_bool(g("wheelchair")),
            "extras": {},
            "note": str(g("note")).strip(),
            "noteLabel": "설명" if str(g("note")).strip() else "",
            "sourceId": args.source_id,
            "sourceDetail": args.source or "사용자 CSV",
            "isSample": False,
        }
        out.append(rec)
    return out


def main():
    ap = argparse.ArgumentParser(description="CSV/XLSX → data/facilities.json 변환")
    ap.add_argument("input", help="변환할 CSV 또는 XLSX 파일")
    ap.add_argument("--out", default=DEFAULT_OUT, help="출력 facilities.json 경로 (기본: ../data/facilities.json)")
    ap.add_argument("--replace", action="store_true", help="기존 시설 목록을 지우고 이 파일로 교체 (기본은 합치기·같은 id 갱신)")
    ap.add_argument("--map", default="", help='컬럼 직접 지정. 예: "name=업체명,address=소재지"')
    ap.add_argument("--district", default="", help="구·군 값이 파일에 없을 때 넣을 값 (예: 사상구)")
    ap.add_argument("--type", default="", help="시설 유형이 파일에 없을 때 넣을 값: food/welfare/culture/transport/medical")
    ap.add_argument("--source", default="사용자 CSV", help="출처 표시 이름")
    ap.add_argument("--source-url", default="", help="출처 URL")
    ap.add_argument("--source-id", default="csv", help="sourceId 값 (기본 csv)")
    ap.add_argument("--coord-source", default="변환한 CSV의 위도·경도", help="좌표 출처 설명")
    ap.add_argument("--id-prefix", default="csv", help="id 접두어 (기본 csv)")
    ap.add_argument("--sheet", default="", help="XLSX 시트 이름 (기본 첫 시트)")
    ap.add_argument("--no-js", action="store_true", help="facilities.js(오프라인용) 다시 쓰지 않음")
    args = ap.parse_args()

    if not os.path.exists(args.input):
        sys.exit(f"파일이 없습니다: {args.input}")
    if args.type and args.type not in ("food", "welfare", "culture", "transport", "medical", "living"):
        sys.exit("--type 은 food / welfare / culture / transport / medical / living 중 하나여야 합니다.")

    rows = read_rows(args.input, args.sheet or None)
    recs = convert(rows, args)
    if not recs:
        sys.exit("변환된 시설이 없습니다. (시설명 컬럼 확인)")

    out_path = os.path.abspath(args.out)
    data = {"meta": {}, "facilities": []}
    if os.path.exists(out_path):
        try:
            data = json.load(open(out_path, encoding="utf-8"))
        except Exception:
            pass
    meta = data.setdefault("meta", {})
    facilities = [] if args.replace else data.get("facilities", [])

    # 같은 id(또는 같은 이름+주소)는 갱신
    def key(f):
        return f.get("id") or (f.get("name"), f.get("address"))
    index = {key(f): i for i, f in enumerate(facilities)}
    added = updated = 0
    for r in recs:
        k = key(r)
        if k in index:
            facilities[index[k]] = r; updated += 1
        else:
            index[k] = len(facilities); facilities.append(r); added += 1
    data["facilities"] = facilities

    # meta 보완
    meta.setdefault("app", "부산 장애인 편의시설 지도")
    districts = meta.get("districts") or []
    for r in recs:
        if r["district"] not in districts:
            districts.append(r["district"])
    meta["districts"] = districts
    if not meta.get("defaultDistrict") and districts:
        meta["defaultDistrict"] = "사상구" if "사상구" in districts else districts[0]
    if meta.get("defaultCenter") is None:
        meta["defaultCenter"] = {"lat": 35.1548, "lng": 128.9880, "label": "사상구 감전동 기준"}
    meta.setdefault("types", [
        {"key": "food", "label": "음식점·카페"}, {"key": "welfare", "label": "관공서·복지"},
        {"key": "culture", "label": "문화·공원"}, {"key": "transport", "label": "교통"}, {"key": "medical", "label": "병원·약국"},
        {"key": "living", "label": "생활 편의"},
    ])
    meta.setdefault("accessKeys", [
        {"key": "ramp", "label": "경사로"}, {"key": "elevator", "label": "엘리베이터"},
        {"key": "toilet", "label": "장애인 화장실"}, {"key": "parking", "label": "장애인 주차장"},
        {"key": "groundFloor", "label": "1층/단차없음"}, {"key": "seatedTable", "label": "입식 테이블"},
    ])
    meta.setdefault("extraLabels", {})
    sources = meta.setdefault("sources", [])
    if not any(s.get("id") == args.source_id for s in sources):
        sources.append({"id": args.source_id, "title": args.source, "publisher": "사용자 입력", "url": args.source_url, "date": "", "license": ""})
    meta.setdefault("dataNotes", [])
    meta.setdefault("dongsByDistrict", {})

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

    if not args.no_js:
        js_path = os.path.join(os.path.dirname(out_path), "facilities.js")
        with open(js_path, "w", encoding="utf-8") as f:
            f.write("// facilities.json 과 같은 내용입니다. file:// 로 index.html을 바로 열 때 사용합니다.\n")
            f.write("window.FACILITIES_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n")

    print(f"완료: {out_path}")
    print(f"  추가 {added}건 · 갱신 {updated}건 · 전체 {len(facilities)}건")
    print("  브라우저에서 새로고침(Ctrl+F5)하면 반영됩니다.")


if __name__ == "__main__":
    main()

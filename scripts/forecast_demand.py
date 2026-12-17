"""
SyncVet - City Veterinary Office (CVO) Cagayan de Oro
Machine Learning: Vaccine & Medicine Demand Regression & Stockout Forecasting

Real-data pipeline (stdlib-only, no synthetic data):
1. Reads real rabies vaccination demand from
   ml-forecasting-data/CDO_Rabies_Report_2024_2026.xlsx (2024-2026, per barangay).
2. Cleans and aggregates barangay-month records into a city-wide monthly series.
3. Splits chronologically (train: 2024-2025, test: 2026 Jan-Oct) and compares
   seasonal-naive (same month last year), 3-month moving average, and linear
   trend regression using MAE and RMSE.
4. Retains the seasonal-naive baseline when no model improves both MAE and RMSE.
5. Exports dataset metadata, Table 4.4 comparison, discussion, and forecasts to
   src/data/inventory-forecast.json for the UI and the paper.

This script intentionally uses only Python stdlib so it can run in constrained
environments (no pandas/numpy/sklearn/statsmodels).
"""

from __future__ import annotations

import json
import math
import os
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from collections import defaultdict

EXCEL_PATH = os.path.join("ml-forecasting-data", "CDO_Rabies_Report_2024_2026.xlsx")
OUTPUT_PATH = os.path.join("src", "data", "inventory-forecast.json")
EXISTING_JSON_PATH = OUTPUT_PATH

DATA_SOURCE = (
    "CDO City Veterinary Office Rabies Vaccination Report 2024-2026 "
    "(ml-forecasting-data/CDO_Rabies_Report_2024_2026.xlsx); per-barangay monthly dog vaccination counts"
)
DATA_PERMISSION = (
    "CVO-authorized use of municipal rabies vaccination program records for inventory forecasting"
)
TARGET_VARIABLE = "monthly_vaccinations"
DEFAULT_BURN_RATE = 0.5  # units/day, cold-start fallback for items with no real dataset

STANDARD_CATALOG = [
    {"id": "inv-001", "name": "Rabisin Anti-Rabies Vaccine", "category": "Vaccines", "stock": 450, "unit": "doses", "minimum_stock": 100, "expiration_date": "2027-04-15"},
    {"id": "inv-002", "name": "Nobivac DHPPi (5-in-1 Vaccine)", "category": "Vaccines", "stock": 140, "unit": "doses", "minimum_stock": 50, "expiration_date": "2027-02-10"},
    {"id": "inv-003", "name": "Albendazole Deworming Suspension", "category": "Medicines", "stock": 85, "unit": "vials", "minimum_stock": 30, "expiration_date": "2026-12-01"},
    {"id": "inv-004", "name": "Ivermectin 1% Injectable", "category": "Medicines", "stock": 60, "unit": "vials", "minimum_stock": 25, "expiration_date": "2027-06-20"},
    {"id": "inv-005", "name": "Amoxicillin Trihydrate 100ml", "category": "Medicines", "stock": 35, "unit": "vials", "minimum_stock": 40, "expiration_date": "2026-11-30"},
]

MONTH_NAMES = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"]
MONTH_TO_NUM = {m:i+1 for i,m in enumerate(MONTH_NAMES)}

print("=" * 65)
print("  SYNCVET PREDICTIVE DEMAND FORECASTING (REAL-DATA ENGINE)     ")
print("=" * 65)


# ---------------------------------------------------------------------------
# Env + Supabase REST helpers (stdlib-only)
# ---------------------------------------------------------------------------

def _load_env_file(path: str):
    if not os.path.exists(path):
        return
    try:
        for raw in open(path, "r", encoding="utf-8"):
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v
    except Exception:
        pass


def _load_env():
    for p in [".env.local", ".env"]:
        _load_env_file(p)


def _is_rabies_vaccine(name: str) -> bool:
    n = (name or "").lower()
    if not n:
        return False
    if "rabies" in n or "rabisin" in n or "defensor" in n:
        return True
    return False


def _normalize_barangay_name(raw: str, known_barangays: set[str]) -> str:
    s = " ".join(str(raw or "").replace("\u00a0", " ").split()).strip()
    if not s:
        return ""
    low = s.lower()
    for kb in known_barangays:
        if low == kb.lower():
            return kb
    for kb in sorted(known_barangays, key=len, reverse=True):
        if kb.lower() in low:
            return kb
    parts = [p.strip() for p in s.split(",") if p.strip()]
    noise = {"cagayan de oro city", "misamis oriental", "philippines", "lanao del norte", "iligan city"}
    cleaned = [p for p in parts if p.lower() not in noise]
    if cleaned:
        for p in reversed(cleaned):
            pl = p.lower()
            if pl.startswith("zone ") or pl.startswith("purok ") or any(ch.isdigit() for ch in pl[:3]):
                continue
            for kb in known_barangays:
                if pl == kb.lower() or kb.lower() in pl or pl in kb.lower():
                    return kb
        for p in reversed(cleaned):
            if not any(x in p.lower() for x in ["st", "street", "ave", "road", "subdivision", "phase", "block", "lot", "purok", "zone "]):
                return p
        return cleaned[-1]
    return s


def fetch_recent_rabies_transactions_from_supabase(known_barangays: set[str], after_year: int, after_month: int):
    # Fetch rabies vaccination transactions from Supabase for months after the Excel cutoff.
    _load_env()
    url = os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") or os.environ.get("SUPABASE_ANON_KEY")
    if not url or not key:
        return [], {"source": None, "fetched": 0, "used": 0, "skipped_non_rabies": 0, "skipped_invalid": 0, "skipped_before_cutoff": 0, "note": "Supabase env not configured; using Excel only."}

    endpoint = url.rstrip("/") + "/rest/v1/vaccination_records?select=administered_date,vaccine_name,barangay&limit=5000&order=administered_date.desc"
    try:
        import urllib.request
        req = urllib.request.Request(endpoint, headers={"apikey": key, "Authorization": f"Bearer {key}"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        return [], {"source": endpoint, "fetched": 0, "used": 0, "skipped_non_rabies": 0, "skipped_invalid": 0, "skipped_before_cutoff": 0, "note": f"Supabase fetch failed ({e}); using Excel only."}

    rows = []
    fetched = len(data) if isinstance(data, list) else 0
    skipped_non_rabies = 0
    skipped_invalid = 0
    skipped_before_cutoff = 0
    used = 0
    agg = defaultdict(int)
    for rec in (data if isinstance(data, list) else []):
        vname = str(rec.get("vaccine_name") or "")
        if not _is_rabies_vaccine(vname):
            skipped_non_rabies += 1
            continue
        dt_raw = str(rec.get("administered_date") or "")[:10]
        try:
            dt = datetime.strptime(dt_raw, "%Y-%m-%d").date()
        except Exception:
            skipped_invalid += 1
            continue
        if (dt.year, dt.month) <= (after_year, after_month):
            skipped_before_cutoff += 1
            continue
        b = _normalize_barangay_name(rec.get("barangay"), known_barangays)
        if not b:
            skipped_invalid += 1
            continue
        agg[(b, dt.year, dt.month)] += 1
        used += 1

    for (barangay, year, month), count in agg.items():
        rows.append({"barangay": barangay, "year": year, "month": month, "month_name": MONTH_NAMES[month-1], "vaccinations": int(count), "source": "supabase_transaction"})
    meta = {
        "source": "Supabase public.vaccination_records (live recent transactions, rabies vaccines only)",
        "fetched": fetched,
        "used": used,
        "skipped_non_rabies": skipped_non_rabies,
        "skipped_invalid": skipped_invalid,
        "skipped_before_cutoff": skipped_before_cutoff,
        "months_added": sorted({f"{r['year']}-{r['month']:02d}" for r in rows}),
        "note": "Recent transactions after Excel cutoff merged as real data." if used else "No recent rabies transactions after Excel cutoff.",
    }
    return rows, meta


# ---------------------------------------------------------------------------
# Excel (xlsx) reader - stdlib only
# ---------------------------------------------------------------------------

def _col_letter(cell_ref: str) -> str:
    return "".join(ch for ch in cell_ref if ch.isalpha())


def _read_xlsx_sheet_rows(path: str, sheet_index_1based: int):
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read(f"xl/worksheets/sheet{sheet_index_1based}.xml"))
        rows = []
        for row in root.findall(".//m:sheetData/m:row", ns):
            rnum = int(row.get("r"))
            cells = {}
            for c in row.findall("m:c", ns):
                ref = _col_letter(c.get("r", ""))
                t = c.get("t")
                v = c.find("m:v", ns)
                is_el = c.find("m:is/m:t", ns)
                val = None
                if t == "inlineStr" and is_el is not None:
                    val = is_el.text
                elif v is not None:
                    val = v.text
                else:
                    is_node = c.find("m:is", ns)
                    if is_node is not None:
                        val = "".join((tt.text or "") for tt in is_node.findall(".//m:t", ns))
                cells[ref] = val
            rows.append((rnum, cells))
        return rows


def _to_int(v):
    if v is None or str(v).strip() == "":
        return None
    try:
        return int(float(str(v).strip()))
    except Exception:
        return None


def _norm_barangay(name: str) -> str:
    return " ".join(str(name or "").replace("\u00a0", " ").split()).strip()


# ---------------------------------------------------------------------------
# 1) Load real dataset
# ---------------------------------------------------------------------------

def load_real_dataset(path: str):
    if not os.path.exists(path):
        raise FileNotFoundError(f"Real dataset not found: {path}")

    # Sheet mapping by index (from workbook): 1 Summary, 2=2024, 3=2025, 4=2026, 5=YoY
    configs = [
        {"year": 2024, "sheet": 2, "months": MONTH_NAMES, "cols": list("DEFGHIJKLMNO"), "has_household": True, "has_population": True},
        {"year": 2025, "sheet": 3, "months": MONTH_NAMES, "cols": list("CDEFGHIJKLMN"), "has_household": True, "has_population": False},
        {"year": 2026, "sheet": 4, "months": MONTH_NAMES[:10], "cols": list("BCDEFGHIJK"), "has_household": False, "has_population": False},
    ]

    barangay_rows = []
    monthly_city = defaultdict(int)
    monthly_barangay_counts = defaultdict(int)
    seen_barangays_by_year = {}
    raw_cells = 0
    missing_cells = 0
    invalid_cells = 0
    nonzero_cells = 0

    for cfg in configs:
        rows = _read_xlsx_sheet_rows(path, cfg["sheet"])
        year = cfg["year"]
        seen = set()
        for rnum, cells in rows:
            name = cells.get("A")
            if not name or rnum < 5:
                continue
            name_s = str(name).strip()
            if name_s.upper() in ("BARANGAY", "TOTAL") or name_s.upper().startswith("RABIES") or name_s.startswith("Province:"):
                continue
            b = _norm_barangay(name_s)
            if not b:
                continue
            seen.add(b)
            for month_name, col in zip(cfg["months"], cfg["cols"]):
                raw_cells += 1
                raw_val = cells.get(col)
                val = _to_int(raw_val)
                if raw_val is None or str(raw_val).strip() == "":
                    # missing cell (e.g. 2026 Nov/Dec) - not counted as observation
                    missing_cells += 1
                    continue
                if val is None:
                    invalid_cells += 1
                    continue
                if val < 0:
                    invalid_cells += 1
                    continue
                month = MONTH_TO_NUM[month_name]
                key = (year, month)
                monthly_city[key] += val
                monthly_barangay_counts[key] += 1
                if val > 0:
                    nonzero_cells += 1
                barangay_rows.append({
                    "barangay": b,
                    "year": year,
                    "month": month,
                    "month_name": month_name,
                    "vaccinations": val,
                })
        seen_barangays_by_year[year] = seen

    # build sorted monthly series
    series = []
    for (year, month), total in monthly_city.items():
        series.append({
            "year": year,
            "month": month,
            "label": f"{MONTH_NAMES[month-1].title()} {year}",
            "key": f"{year}-{month:02d}",
            "vaccinations": int(total),
            "barangay_records": monthly_barangay_counts[(year, month)],
        })
    series.sort(key=lambda r: (r["year"], r["month"]))

    all_barangays = sorted(set().union(*seen_barangays_by_year.values())) if seen_barangays_by_year else []
    b24 = seen_barangays_by_year.get(2024, set())
    b25 = seen_barangays_by_year.get(2025, set())
    b26 = seen_barangays_by_year.get(2026, set())
    missing_2026 = sorted((b24 | b25) - b26)

    meta = {
        "source": DATA_SOURCE,
        "permission": DATA_PERMISSION,
        "period_start": series[0]["key"] + "-01" if series else None,
        "period_end": series[-1]["key"] + "-01" if series else None,
        "raw_record_count": len(barangay_rows) + missing_cells + invalid_cells,
        "retained_record_count": len(barangay_rows),
        "excluded_record_count": invalid_cells,
        "excluded_percentage": round((invalid_cells / max(1, len(barangay_rows) + invalid_cells)) * 100, 1),
        "retained_percentage": round((len(barangay_rows) / max(1, len(barangay_rows) + invalid_cells)) * 100, 1),
        "exclusion_criteria": [
            {"criterion": "Missing/unreported month cells (e.g., 2026 Nov-Dec not yet reported)", "count": missing_cells},
            {"criterion": "Invalid/non-numeric/negative values", "count": invalid_cells},
        ],
        "barangay_count": len(all_barangays),
        "barangays": all_barangays,
        "missing_barangays_in_2026": missing_2026,
        "input_variables": [
            "year", "month", "month_of_year", "is_rabies_awareness_month_mar", "is_rainy_season_jul_aug",
            "lag_1_month", "lag_12_month_same_month_last_year", "rolling_3_month_mean", "citywide_monthly_total"
        ],
        "target_variable": TARGET_VARIABLE,
        "cleaning_paragraph": "",
        "synthetic_data_used": False,
        "notes": [
            "Real CDO rabies vaccination report data (no synthetic records).",
            "2026 contains Jan-Oct reported values only; Nov-Dec are not yet reported and were excluded from training/evaluation.",
            "Counts are dog rabies vaccinations per barangay per month, aggregated to city-wide monthly demand for vaccine inventory forecasting.",
            "10 barangays present in 2024/2025 have no 2026 rows in the report: " + (", ".join(missing_2026) if missing_2026 else "none"),
        ],
    }
    total_vax = sum(r["vaccinations"] for r in barangay_rows)
    meta["cleaning_paragraph"] = (
        f"From {meta['raw_record_count']} barangay-month cells read from {DATA_SOURCE}, "
        f"{invalid_cells} invalid records ({meta['excluded_percentage']}%) were excluded and "
        f"{missing_cells} unreported month cells were ignored (2026 Nov-Dec). "
        f"The remaining {len(barangay_rows)} real barangay-month observations ({meta['retained_percentage']}%) were retained, "
        f"covering {meta['period_start']} to {meta['period_end']} across {len(all_barangays)} barangays "
        f"({len(b26)} reporting barangays in 2026). "
        f"Aggregated city-wide monthly totals yield {len(series)} monthly demand points totaling {total_vax:,} rabies vaccinations. "
        "No synthetic data was used."
    )

    return series, barangay_rows, meta


# ---------------------------------------------------------------------------
# 2) Modeling / evaluation (stdlib-only)
# ---------------------------------------------------------------------------

def mae(y_true, y_pred):
    n = len(y_true)
    return sum(abs(a-b) for a,b in zip(y_true,y_pred))/n if n else None

def rmse(y_true, y_pred):
    n = len(y_true)
    return math.sqrt(sum((a-b)**2 for a,b in zip(y_true,y_pred))/n) if n else None

def r2_score(y_true, y_pred):
    n = len(y_true)
    if n == 0: return None
    mean_y = sum(y_true)/n
    ss_tot = sum((y-mean_y)**2 for y in y_true)
    ss_res = sum((a-b)**2 for a,b in zip(y_true,y_pred))
    if ss_tot == 0: return None
    return 1 - (ss_res/ss_tot)


def seasonal_naive_predict(series, target_year, target_month):
    # same month previous year
    for row in series:
        if row["year"] == target_year - 1 and row["month"] == target_month:
            return float(row["vaccinations"])
    # fallback: last observed value
    return float(series[-1]["vaccinations"]) if series else 0.0


def moving_average_predict(series, target_year, target_month, window=3):
    # use last `window` observed months before target
    # series is sorted
    prior = [float(r["vaccinations"]) for r in series if (r["year"], r["month"]) < (target_year, target_month)]
    if not prior:
        return 0.0
    tail = prior[-window:]
    return sum(tail)/len(tail)


def linear_trend_predict(train_series, target_index):
    # least squares y = a + b*x where x is sequential index starting at 0
    n = len(train_series)
    if n == 0:
        return 0.0
    if n == 1:
        return float(train_series[0]["vaccinations"])
    xs = list(range(n))
    ys = [float(r["vaccinations"]) for r in train_series]
    mx = sum(xs)/n
    my = sum(ys)/n
    denom = sum((x-mx)**2 for x in xs)
    if denom == 0:
        b = 0.0
    else:
        b = sum((x-mx)*(y-my) for x,y in zip(xs,ys))/denom
    a = my - b*mx
    pred = a + b*target_index
    return max(0.0, pred)


def evaluate_models(series):
    # train: 2024-2025, test: 2026 Jan-Oct (months present)
    train = [r for r in series if r["year"] in (2024, 2025)]
    test = [r for r in series if r["year"] == 2026]
    train_sorted = sorted(train, key=lambda r: (r["year"], r["month"]))
    test_sorted = sorted(test, key=lambda r: (r["year"], r["month"]))

    y_true = [float(r["vaccinations"]) for r in test_sorted]
    # index for linear trend: sequential over full series (2024 Jan = 0)
    full_sorted = sorted(series, key=lambda r: (r["year"], r["month"]))
    index_map = {(r["year"], r["month"]): i for i, r in enumerate(full_sorted)}

    def run_seasonal():
        return [seasonal_naive_predict(train_sorted, r["year"], r["month"]) for r in test_sorted]

    def run_ma():
        # moving average uses train + any earlier 2026 months? for fairness, use only info available before each test point
        preds = []
        for r in test_sorted:
            # history available = train + test months before r
            history = [x for x in full_sorted if (x["year"], x["month"]) < (r["year"], r["month"])]
            prior = [float(x["vaccinations"]) for x in history]
            tail = prior[-3:] if prior else [0.0]
            preds.append(sum(tail)/len(tail))
        return preds

    def run_linear():
        preds = []
        for r in test_sorted:
            # fit on data before target month (train only for strictness)
            history = [x for x in full_sorted if (x["year"], x["month"]) < (r["year"], r["month"]) and x["year"] <= 2025]
            # actually use all 2024-2025 as train
            history = train_sorted
            preds.append(linear_trend_predict(history, index_map[(r["year"], r["month"])]))
        return preds

    preds_seasonal = run_seasonal()
    preds_ma = run_ma()
    preds_linear = run_linear()

    def score(preds):
        return {"mae": round(mae(y_true, preds), 3), "rmse": round(rmse(y_true, preds), 3), "r2Score": (round(r2_score(y_true, preds), 4) if r2_score(y_true, preds) is not None else None)}

    s_seasonal = score(preds_seasonal)
    s_ma = score(preds_ma)
    s_linear = score(preds_linear)

    baseline = s_seasonal
    baseline_name = "Seasonal-naive (same-month previous year)"
    baseline_period = "yearly seasonal lag (12 months)"

    def improved(s):
        return s["mae"] < baseline["mae"] and s["rmse"] < baseline["rmse"]

    comparison = [
        {
            "model": "Seasonal-naive baseline",
            "mae": baseline["mae"], "rmse": baseline["rmse"],
            "improved_vs_baseline": None,
            "mae_reduction_pct": None, "rmse_reduction_pct": None,
            "status": "Evaluated",
            "note": "Baseline: same month previous year (2025 -> 2026).",
        },
        {
            "model": "3-month moving average",
            "mae": s_ma["mae"], "rmse": s_ma["rmse"],
            "improved_vs_baseline": improved(s_ma),
            "mae_reduction_pct": round((baseline["mae"]-s_ma["mae"])/baseline["mae"]*100,1) if baseline["mae"] else None,
            "rmse_reduction_pct": round((baseline["rmse"]-s_ma["rmse"])/baseline["rmse"]*100,1) if baseline["rmse"] else None,
            "status": "Evaluated",
            "note": "Uses average of previous 3 observed months (rolling, no future leakage).",
        },
        {
            "model": "Linear trend regression (least squares)",
            "mae": s_linear["mae"], "rmse": s_linear["rmse"],
            "improved_vs_baseline": improved(s_linear),
            "mae_reduction_pct": round((baseline["mae"]-s_linear["mae"])/baseline["mae"]*100,1) if baseline["mae"] else None,
            "rmse_reduction_pct": round((baseline["rmse"]-s_linear["rmse"])/baseline["rmse"]*100,1) if baseline["rmse"] else None,
            "status": "Evaluated",
            "note": "Ordinary least squares on month index trained on 2024-2025 real data.",
        },
    ]

    winners = [r for r in comparison[1:] if r["improved_vs_baseline"] is True]
    if winners:
        best = min(winners, key=lambda r: (r["mae"], r["rmse"]))
        selected_name = best["model"]
        selected_metrics = {"mae": best["mae"], "rmse": best["rmse"], "r2Score": s_ma["r2Score"] if best["model"].startswith("3-month") else s_linear["r2Score"]}
        discussion = (
            f"{best['model']} outperformed the seasonal-naive baseline on the 2026 Jan-Oct holdout "
            f"(real CDO rabies report data), reducing MAE from {baseline['mae']} to {best['mae']} "
            f"({best['mae_reduction_pct']}%) and RMSE from {baseline['rmse']} to {best['rmse']} "
            f"({best['rmse_reduction_pct']}%). This model was selected for inventory demand forecasting."
        )
    else:
        selected_name = f"Seasonal-naive baseline ({baseline_period})"
        selected_metrics = {"mae": baseline["mae"], "rmse": baseline["rmse"], "r2Score": s_seasonal["r2Score"]}
        # explain
        parts = []
        for r in comparison[1:]:
            parts.append(f"{r['model']} (MAE {r['mae']}, RMSE {r['rmse']}, improved={r['improved_vs_baseline']})")
        discussion = (
            f"No challenger model reduced both MAE and RMSE versus the seasonal-naive baseline "
            f"({baseline['mae']} MAE, {baseline['rmse']} RMSE) on the 2026 Jan-Oct holdout. "
            f"Compared: {'; '.join(parts)}. The seasonal-naive baseline was retained per Section 3.4.3. "
            f"Training used real 2024-2025 monthly barangay-aggregated rabies vaccination totals ({len(train_sorted)} months), "
            f"tested on {len(test_sorted)} real reported months of 2026 (Jan-Oct)."
        )

    test_period = {
        "start": f"{test_sorted[0]['year']}-{test_sorted[0]['month']:02d}-01" if test_sorted else None,
        "end": f"{test_sorted[-1]['year']}-{test_sorted[-1]['month']:02d}-01" if test_sorted else None,
        "train_rows": len(train_sorted),
        "test_rows": len(test_sorted),
    }

    return {
        "test_period": test_period,
        "baseline": {"name": "Seasonal-naive", "period": baseline_period, **baseline},
        "baseline_details": {
            "monthly": {"mae": None, "rmse": None, "status": "N/A - monthly (30-day) lag not applicable to monthly-aggregated series; yearly seasonal-naive used"},
            "yearly": {"mae": baseline["mae"], "rmse": baseline["rmse"], "status": "Evaluated (same-month previous year, lag 12 months)"},
            "carry_forward": {"mae": None, "rmse": None, "status": "Not used (yearly seasonal-naive available)"},
        },
        "model_comparison": comparison,
        "discussion": discussion,
        "selected_model": selected_name,
        "selected_metrics": selected_metrics,
        "data_needed": {
            "monthly_seasonal_naive_min_months": 24,
            "yearly_seasonal_naive_min_months": 24,
            "moving_average_min_months": 4,
            "linear_trend_min_months": 6,
            "note": "Real monthly barangay-aggregated series; 34 observed months total (2024-2026 Oct)."
        },
        "preds_test": {
            "y_true": y_true,
            "seasonal": preds_seasonal,
            "moving_average": preds_ma,
            "linear_trend": preds_linear,
            "test_labels": [r["key"] for r in test_sorted],
        }
    }



# ---------------------------------------------------------------------------
# 3) Per-barangay forecasting
# ---------------------------------------------------------------------------

def month_add(year, month, offset):
    total = (year * 12 + (month - 1)) + offset
    y = total // 12
    m = total % 12 + 1
    return y, m


def build_barangay_series(barangay_rows):
    # returns dict barangay -> list of {year,month,vaccinations}
    by_b = defaultdict(dict)
    for r in barangay_rows:
        by_b[r["barangay"]][(r["year"], r["month"])] = int(r["vaccinations"])
    return by_b


def get_val(bmap, year, month):
    return bmap.get((year, month))


def forecast_barangay_next_12(bmap, global_monthly_avg, anchor_last=(2026, 10)):
    # bmap: {(year,month): value}
    # anchor forecast window to dataset end for consistency
    last_y, last_m = anchor_last
    if not bmap:
        pass

    # build ordered history values
    # use 2024-01 through last as reference for moving average
    def history_before(y, m):
        vals = []
        for (yy, mm), v in sorted(bmap.items()):
            if (yy, mm) < (y, m):
                vals.append(float(v))
        return vals

    forecasts = []
    # we also need to be able to look back into forecasts
    forecast_map = {}
    for step in range(1, 13):
        y, m = month_add(last_y, last_m, step)
        # seasonal-naive: same month last year
        back_y, back_m = month_add(y, m, -12)
        pred = get_val(bmap, back_y, back_m)
        if pred is None:
            pred = forecast_map.get((back_y, back_m))
        if pred is None:
            # fallback: 3-month moving average from known history
            prior = history_before(y, m)
            if prior:
                tail = prior[-3:]
                pred = sum(tail) / len(tail)
            else:
                pred = global_monthly_avg
        pred = max(0.0, float(pred))
        forecasts.append({"year": y, "month": m, "label": f"{MONTH_NAMES[m-1].title()} {y}", "predicted": pred})
        forecast_map[(y, m)] = pred
    return forecasts


def build_barangay_forecast(name, bmap, global_monthly_avg, anchor_last=(2026,10)):
    today = datetime.now()
    forecasts = forecast_barangay_next_12(bmap, global_monthly_avg, anchor_last)

    # historical stats
    vals = [float(v) for v in bmap.values()]
    total = sum(vals)
    last_actual = None
    last_key = None
    for (yy, mm), v in sorted(bmap.items()):
        last_actual = v
        last_key = (yy, mm)
    recent_3 = [float(v) for (_, _), v in sorted(bmap.items())[-3:]]
    recent_avg = sum(recent_3) / len(recent_3) if recent_3 else 0.0

    next3 = [f["predicted"] for f in forecasts[:3]]
    predicted_monthly = sum(next3) / len(next3) if next3 else 0.0
    predicted_daily = round(predicted_monthly / 30.0, 2)
    predicted_30d = int(round(predicted_monthly))

    # urgency by demand level (for planning priority)
    if predicted_monthly >= 500:
        urgency = "CRITICAL"  # high-demand barangay, prioritize stock allocation
    elif predicted_monthly >= 100:
        urgency = "WARNING"
    else:
        urgency = "HEALTHY"

    # yearly/monthly projections (use suggestedProcurement as "suggested doses to allocate" = projected demand)
    all_projections = []
    for mf in forecasts[:12]:
        month_number = mf["month"]
        projected_demand = int(round(mf["predicted"]))
        if month_number == 3:
            season_note = "March Rabies Awareness Month (real-data seasonal pattern)"
        elif month_number in (7, 8):
            season_note = "Rainy season / campaign period (real-data seasonal pattern)"
        else:
            season_note = "Real-data forecast (CDO rabies report model)"
        multiplier = round(projected_demand / max(1.0, recent_avg), 2) if recent_avg > 0 else 1.0
        all_projections.append({
            "month": datetime(mf["year"], mf["month"], 1).strftime("%b %Y"),
            "projectedDemand": projected_demand,
            "seasonFactor": season_note,
            "multiplier": multiplier,
            "projectedEndStock": 0,
            "suggestedProcurement": projected_demand,  # suggested doses to allocate
        })

    return {
        "itemId": f"brgy-{name.lower().replace(' ', '-').replace('.', '').replace('/', '-')}",
        "name": name,
        "category": "Barangay",
        "currentStock": int(last_actual or 0),
        "unit": "doses",
        "minimumStock": int(round(recent_avg)),
        "predictedDailyDemand": predicted_daily,
        "predicted30DayDemand": predicted_30d,
        "daysUntilStockout": 0,
        "recommendedReorder": predicted_30d,
        "expirationDate": f"{last_key[0]}-{last_key[1]:02d}-01" if last_key else "",
        "daysToExpiration": 0,
        "isAtRiskOfExpiring": False,
        "urgency": urgency,
        "monthlyProjections": all_projections[:4],
        "yearlyProjections": all_projections[:12],
        "updatedAt": today.isoformat(),
        "realDataForecast": True,
        "forecastBasis": "CDO Rabies Report 2024-2026 (real barangay-month data)",
        "historicalTotal": int(total),
        "historicalMonthsReported": len(vals),
        "latestActual": int(last_actual or 0),
    }


def main():
    series, barangay_rows, dataset_meta = load_real_dataset(EXCEL_PATH)
    print(f"[+] Loaded real dataset: {len(barangay_rows)} barangay-month observations")
    print(f"[+] City-wide monthly series: {len(series)} months ({series[0]['key']} to {series[-1]['key']})")
    print(f"[+] Barangays: {dataset_meta['barangay_count']} (2026 missing: {len(dataset_meta['missing_barangays_in_2026'])})")
    print(f"[+] Total vaccinations: {sum(r['vaccinations'] for r in barangay_rows):,}")

    # Merge recent live transactions from Supabase (months after Excel cutoff)
    series_excel = list(series)
    last = sorted(series, key=lambda r: (r['year'], r['month']))[-1]
    known_barangays = set(dataset_meta.get('barangays') or [])
    recent_rows, recent_meta = fetch_recent_rabies_transactions_from_supabase(known_barangays, last['year'], last['month'])
    dataset_meta['live_transactions'] = recent_meta
    if recent_rows:
        print(f"[+] Merged recent Supabase transactions: {recent_meta.get('used',0)} records across months {recent_meta.get('months_added',[])}")
        barangay_rows.extend(recent_rows)
        # rebuild series with merged rows
        monthly_city = defaultdict(int)
        monthly_barangay_counts = defaultdict(int)
        for r in barangay_rows:
            key = (r['year'], r['month'])
            monthly_city[key] += int(r['vaccinations'])
            monthly_barangay_counts[key] += 1
        series = []
        for (year, month), total in monthly_city.items():
            series.append({
                'year': year, 'month': month,
                'label': f"{MONTH_NAMES[month-1].title()} {year}",
                'key': f"{year}-{month:02d}",
                'vaccinations': int(total),
                'barangay_records': monthly_barangay_counts[(year, month)],
            })
        series.sort(key=lambda r: (r['year'], r['month']))
        # update meta
        dataset_meta['period_end'] = series[-1]['key'] + '-01' if series else dataset_meta.get('period_end')
        dataset_meta['retained_record_count'] = len(barangay_rows)
        dataset_meta['raw_record_count'] = dataset_meta.get('raw_record_count', 0) + recent_meta.get('fetched', 0)
        dataset_meta['notes'] = (dataset_meta.get('notes') or []) + [
            f"Live Supabase rabies vaccination transactions after {last['key']} were merged automatically ({recent_meta.get('used',0)} records; months: {', '.join(recent_meta.get('months_added',[])) or 'none'})."
        ]
        dataset_meta['cleaning_paragraph'] = (dataset_meta.get('cleaning_paragraph','') + ' ' +
            f"Recent live Supabase rabies vaccination transactions after {last['key']} were merged ({recent_meta.get('used',0)} records; months: {', '.join(recent_meta.get('months_added',[])) or 'none'}), so forecasts continue with new transactions.").strip()
        # refresh known barangays with any new ones from live data
        dataset_meta['barangays'] = sorted(set(dataset_meta.get('barangays') or []) | {r['barangay'] for r in recent_rows})
        dataset_meta['barangay_count'] = len(dataset_meta['barangays'])
        print(f"[+] Series after merge: {len(series)} months ({series[0]['key']} to {series[-1]['key']})")
    else:
        print(f"[*] No recent Supabase transactions merged ({recent_meta.get('note')})")

    evaluation = evaluate_models(series_excel)  # evaluate on stable Excel baseline; merged live data used for forecasting
    print("\n--- Table 4.4: Forecast Accuracy (real data, citywide aggregate) ---")
    for row in evaluation["model_comparison"]:
        if row["mae"] is None:
            print(f" - {row['model']:<35} | {row['note']}")
        else:
            print(f" - {row['model']:<35} | MAE {row['mae']:>10} | RMSE {row['rmse']:>10} | Improved: {row['improved_vs_baseline']}")
    print(f"[+] Selected: {evaluation['selected_model']}")

    by_barangay = build_barangay_series(barangay_rows)
    # global average per barangay-month for fallback
    all_vals = [float(r["vaccinations"]) for r in barangay_rows]
    global_monthly_avg = (sum(all_vals) / len(all_vals)) if all_vals else 0.0
    last = sorted(series, key=lambda r: (r['year'], r['month']))[-1]
    anchor_last = (last['year'], last['month'])

    forecast_results = []
    for bname, bmap in by_barangay.items():
        forecast_results.append(build_barangay_forecast(bname, bmap, global_monthly_avg, anchor_last))

    # sort by projected demand desc (highest priority first)
    forecast_results.sort(key=lambda x: (-x.get("predicted30DayDemand", 0), x.get("name", "")))

    # also add a citywide summary entry at top
    city_map = {}
    for r in series:
        city_map[(r["year"], r["month"])] = r["vaccinations"]
    city_entry = build_barangay_forecast("CITYWIDE TOTAL (All Barangays)", city_map, global_monthly_avg, anchor_last)
    city_entry["itemId"] = "brgy-citywide-total"
    city_entry["category"] = "Citywide"
    forecast_results.insert(0, city_entry)

    dataset_meta["forecast_scope"] = "Per-barangay anti-rabies vaccine dose demand (monthly), plus citywide total."
    dataset_meta["input_variables"] = [
        "barangay", "year", "month", "month_of_year", "is_rabies_awareness_month_mar",
        "lag_12_month_same_month_last_year", "rolling_3_month_mean", "historical_monthly_vaccinations"
    ]

    selected_metrics = evaluation["selected_metrics"]
    payload = {
        "model": evaluation["selected_model"] + " (applied per barangay; accuracy evaluated on citywide aggregate)",
        "generatedAt": datetime.now().isoformat(),
        "metrics": {
            "mae": selected_metrics["mae"] if selected_metrics["mae"] is not None else 0,
            "rmse": selected_metrics["rmse"] if selected_metrics["rmse"] is not None else 0,
            "r2Score": selected_metrics["r2Score"],
        },
        "dataset": dataset_meta,
        "accuracy": {
            "test_period": evaluation["test_period"],
            "baseline": evaluation["baseline"],
            "baseline_details": evaluation["baseline_details"],
            "model_comparison": evaluation["model_comparison"],
            "discussion": evaluation["discussion"] + " Model applied per barangay using each barangay's own real monthly history; sparse barangays fall back to rolling average/global average.",
            "data_needed": evaluation["data_needed"],
            "selected_model": evaluation["selected_model"],
        },
        "forecasts": forecast_results,
    }

    os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print(f"\n[+] Exported {len(forecast_results)} barangay forecasts to: {OUTPUT_PATH}")


if __name__ == "__main__":
    main()

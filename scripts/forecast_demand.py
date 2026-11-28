"""
SyncVet - City Veterinary Office (CVO) Cagayan de Oro
Machine Learning: Vaccine & Medicine Demand Regression & Stockout Forecasting

Paper-aligned pipeline (Sections 4.2.1 - 4.2.3):
1. Reads raw consumption records from Supabase (v_daily_item_consumption, with a
   vaccination_records fallback) and records cleaning/provenance metadata.
2. Cleans and aggregates records; synthetic data is disabled by default so that
   reported counts and accuracy reflect real records only.
3. Splits chronologically and compares seasonal-naive (monthly / yearly),
   exponential smoothing, and random forest regression using MAE and RMSE.
4. Retains the seasonal-naive baseline whenever no model improves upon it.
5. Exports dataset metadata, Table 4.4 comparison, discussion, and forecasts to
   src/data/inventory-forecast.json for the UI and the paper.
6. Saves the trained model artifact to models/demand_forecast_model.joblib.
"""

import json
import math
import os
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

import joblib
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

load_dotenv(".env")
load_dotenv(".env.local")

SUPABASE_URL = os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get(
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
)

# Paper integrity: never replace real history with generated data. Set the env
# var below to "true" ONLY for local synthetic smoke tests, never for results.
ALLOW_SYNTHETIC = os.environ.get("ALLOW_SYNTHETIC_FORECAST_DATA", "false").lower() == "true"

DATA_SOURCE = (
    "Supabase public.vaccination_records (City Veterinary Office vaccination "
    "dispensation records); preferred view: public.v_daily_item_consumption"
)
DATA_PERMISSION = (
    "CVO-authorized use of municipal vaccination dispensation records for "
    "inventory forecasting"
)

SEASONAL_PERIODS = {"monthly": 30, "yearly": 365}
SEASONAL_TOLERANCE_DAYS = {"monthly": 3, "yearly": 7}
MIN_TRAIN_ROWS_FOR_RF = 10
MIN_TRAIN_ROWS_FOR_ETS = 3
TEST_FRACTION = 0.2
DEFAULT_BURN_RATE = 0.5
LAGS = [1, 2, 7, 14, 30, 365]
BASE_FEATURES = [
    "day_of_week",
    "month",
    "day_of_year",
    "is_weekend",
    "is_rabies_awareness_month",
] + [f"lag_{lag}" for lag in LAGS] + ["rolling_7d_mean", "rolling_14d_mean"]
TARGET_VARIABLE = "units_consumed"

EXCLUSION_LABELS = {
    "missing_or_invalid_date": "Missing or unparseable consumption date",
    "missing_item_name": "Blank or missing vaccine/item name",
    "non_numeric_units": "Non-numeric consumption quantity",
    "negative_units": "Negative consumption quantity",
    "duplicate_consolidated": "Duplicate item-date rows consolidated into one record",
}

STANDARD_CATALOG = [
    {"id": "inv-001", "name": "Rabisin Anti-Rabies Vaccine", "category": "Vaccines", "stock": 450, "unit": "doses", "minimum_stock": 100, "expiration_date": "2027-04-15"},
    {"id": "inv-002", "name": "Nobivac DHPPi (5-in-1 Vaccine)", "category": "Vaccines", "stock": 140, "unit": "doses", "minimum_stock": 50, "expiration_date": "2027-02-10"},
    {"id": "inv-003", "name": "Albendazole Deworming Suspension", "category": "Medicines", "stock": 85, "unit": "vials", "minimum_stock": 30, "expiration_date": "2026-12-01"},
    {"id": "inv-004", "name": "Ivermectin 1% Injectable", "category": "Medicines", "stock": 60, "unit": "vials", "minimum_stock": 25, "expiration_date": "2027-06-20"},
    {"id": "inv-005", "name": "Amoxicillin Trihydrate 100ml", "category": "Medicines", "stock": 35, "unit": "vials", "minimum_stock": 40, "expiration_date": "2026-11-30"},
]

print("=" * 65)
print("  SYNCVET PREDICTIVE DEMAND FORECASTING (PAPER-ALIGNED ENGINE)  ")
print("=" * 65)


# ---------------------------------------------------------------------------
# 4.2.1 Dataset: retrieval, cleaning, and provenance
# ---------------------------------------------------------------------------

def _parse_date(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text[:10], fmt).date()
        except ValueError:
            continue
    return None


def _synthetic_records(inventory_items):
    """Development-only generator. Never used when paper results are produced."""
    np.random.seed(42)
    profiles = {
        "Rabisin Anti-Rabies Vaccine": (18, 5, 2.2),
        "Nobivac DHPPi (5-in-1 Vaccine)": (8, 3, 1.1),
        "Albendazole Deworming Suspension": (6, 2, 1.3),
        "Ivermectin 1% Injectable": (4, 1.5, 1.0),
        "Amoxicillin Trihydrate 100ml": (5, 2, 1.0),
    }
    records = []
    start = datetime.now().date() - timedelta(days=90)
    for day in range(90):
        current = start + timedelta(days=day)
        for item in inventory_items:
            mean, std, march = profiles.get(item["name"], (5, 2, 1.0))
            factor = (0.4 if current.weekday() >= 5 else 1.0) * (march if current.month == 3 else 1.0)
            units = max(0, int(round(np.random.normal(mean * factor, std))))
            records.append({
                "consumption_date": current.isoformat(),
                "item_name": item["name"],
                "category": item.get("category", "General"),
                "units_consumed": units,
                "barangay": "Synthetic",
            })
    return records


def fetch_data():
    """Fetch raw consumption records and inventory items from Supabase."""
    client = None
    if SUPABASE_URL and SUPABASE_KEY:
        try:
            from supabase import create_client

            client = create_client(SUPABASE_URL, SUPABASE_KEY)
            print("[+] Connected to Supabase:", SUPABASE_URL[:30] + "...")
        except Exception as exc:
            print(f"[!] Could not connect to Supabase: {exc}")

    inventory_items = []
    raw_records = []

    if client:
        try:
            res = client.table("inventory_items").select("*").execute()
            inventory_items = res.data or []
            print(f"[+] Retrieved {len(inventory_items)} inventory items.")
        except Exception as exc:
            print(f"[!] Could not read inventory_items: {exc}")

        try:
            res = client.table("v_daily_item_consumption").select("*").execute()
            raw_records = res.data or []
            print(f"[+] Retrieved {len(raw_records)} rows from v_daily_item_consumption.")
        except Exception as exc:
            print(f"[*] Consumption view unavailable ({exc}); falling back to vaccination_records.")
            try:
                res = client.table("vaccination_records").select(
                    "administered_date, vaccine_name, barangay"
                ).execute()
                raw_records = [
                    {
                        "consumption_date": row.get("administered_date"),
                        "item_name": row.get("vaccine_name"),
                        "category": "Vaccines",
                        "barangay": row.get("barangay") or "City-Wide",
                        "units_consumed": 1,
                    }
                    for row in (res.data or [])
                ]
                print(f"[+] Retrieved {len(raw_records)} raw vaccination records.")
            except Exception as exc2:
                print(f"[!] Could not query vaccination_records: {exc2}")

    if not inventory_items:
        print("[*] Using standard CVO inventory catalog baseline.")
        inventory_items = list(STANDARD_CATALOG)

    if ALLOW_SYNTHETIC and not raw_records:
        print("[!] SYNTHETIC MODE ENABLED - results must not be used in the paper.")
        raw_records = _synthetic_records(inventory_items)

    return raw_records, inventory_items


def clean_records(raw_records):
    """Clean raw consumption rows and build Table 4.3 metadata."""
    raw_count = len(raw_records)
    excluded = Counter()
    cleaned = []

    for row in raw_records:
        record_date = _parse_date(
            row.get("consumption_date") or row.get("administered_date")
        )
        item_name = str(
            row.get("item_name") or row.get("vaccine_name") or ""
        ).strip()
        units_raw = row.get("units_consumed", 1)

        if not record_date:
            excluded["missing_or_invalid_date"] += 1
            continue
        if not item_name:
            excluded["missing_item_name"] += 1
            continue
        try:
            units = float(units_raw)
        except (TypeError, ValueError):
            excluded["non_numeric_units"] += 1
            continue
        if units < 0:
            excluded["negative_units"] += 1
            continue

        cleaned.append({
            "consumption_date": record_date,
            "item_name": item_name,
            "category": str(row.get("category") or "General"),
            "units_consumed": units,
            "barangay": str(row.get("barangay") or "").strip(),
        })

    # Consolidate repeated item-date rows instead of dropping their demand.
    grouped = {}
    for row in cleaned:
        key = (row["consumption_date"], row["item_name"])
        if key in grouped:
            grouped[key]["units_consumed"] += row["units_consumed"]
            excluded["duplicate_consolidated"] += 1
        else:
            grouped[key] = dict(row)

    retained = sorted(grouped.values(), key=lambda r: (r["consumption_date"], r["item_name"]))
    excluded_total = sum(excluded.values())
    barangays = sorted({row["barangay"] for row in cleaned if row["barangay"]})
    period_start = min((r["consumption_date"] for r in retained), default=None)
    period_end = max((r["consumption_date"] for r in retained), default=None)

    breakdown = "; ".join(
        f"{EXCLUSION_LABELS[key]}: {count}"
        for key, count in excluded.items()
        if count
    ) or "none"
    excluded_pct = round(100.0 * excluded_total / raw_count, 1) if raw_count else 0.0
    retained_pct = round(100.0 * len(retained) / raw_count, 1) if raw_count else 0.0

    if raw_count == 0:
        paragraph = (
            "No raw consumption records were available for the study period. "
            "No records were excluded, and no observations were retained for training; "
            "the module therefore operated in cold-start mode using the seasonal-naive "
            "baseline fallback described in Section 3.4.3."
        )
    else:
        paragraph = (
            f"From {raw_count} raw consumption records obtained from {DATA_SOURCE}, "
            f"{excluded_total} records ({excluded_pct}%) were excluded or consolidated "
            f"({breakdown}). The remaining {len(retained)} records ({retained_pct}%) were "
            f"retained for forecasting"
            + (f", covering {period_start.isoformat()} to {period_end.isoformat()}" if period_start else "")
            + (f" and representing {len(barangays)} barangays" if barangays else "")
            + ". Duplicate item-date rows were summed rather than discarded so that "
            "consumption volume was preserved."
        )

    input_variables = BASE_FEATURES + [
        f"item_{name}" for name in sorted({row["item_name"] for row in retained})
    ]

    meta = {
        "source": DATA_SOURCE,
        "permission": DATA_PERMISSION,
        "period_start": period_start.isoformat() if period_start else None,
        "period_end": period_end.isoformat() if period_end else None,
        "raw_record_count": raw_count,
        "retained_record_count": len(retained),
        "excluded_record_count": excluded_total,
        "excluded_percentage": excluded_pct,
        "retained_percentage": retained_pct,
        "exclusion_criteria": [
            {"criterion": EXCLUSION_LABELS[key], "count": count}
            for key, count in excluded.items()
            if count
        ],
        "barangay_count": len(barangays),
        "barangays": barangays,
        "input_variables": input_variables,
        "target_variable": TARGET_VARIABLE,
        "cleaning_paragraph": paragraph,
        "synthetic_data_used": ALLOW_SYNTHETIC,
    }
    return pd.DataFrame(retained), meta


# ---------------------------------------------------------------------------
# Feature engineering (strictly past-only, so evaluation has no leakage)
# ---------------------------------------------------------------------------

def feature_columns(item_names):
    return BASE_FEATURES + [f"item_{name}" for name in sorted(set(item_names))]


def engineer_features(frame, reference, item_names):
    """Build tabular features using only observations strictly before each row's date."""
    reference = reference.sort_values(["item_name", "consumption_date"])
    history = defaultdict(list)
    for _, row in reference.iterrows():
        history[row["item_name"]].append(
            (row["consumption_date"], float(row["units_consumed"]))
        )

    all_items = sorted(
        set(item_names) | set(frame["item_name"]) | set(reference["item_name"])
    )
    records = []

    for _, row in frame.iterrows():
        current_date = row["consumption_date"]
        item_name = row["item_name"]
        past = [
            (hist_date, value)
            for hist_date, value in history.get(item_name, [])
            if hist_date < current_date
        ]

        features = {
            "day_of_week": current_date.weekday(),
            "month": current_date.month,
            "day_of_year": current_date.timetuple().tm_yday,
            "is_weekend": int(current_date.weekday() >= 5),
            "is_rabies_awareness_month": int(current_date.month == 3),
        }
        for lag in LAGS:
            cutoff = current_date - timedelta(days=lag)
            values = [value for hist_date, value in past if hist_date <= cutoff]
            features[f"lag_{lag}"] = values[-1] if values else 0.0

        for window in (7, 14):
            cutoff = current_date - timedelta(days=window)
            values = [value for hist_date, value in past if hist_date >= cutoff]
            features[f"rolling_{window}d_mean"] = float(np.mean(values)) if values else 0.0

        for name in all_items:
            features[f"item_{name}"] = float(name == item_name)
        features[TARGET_VARIABLE] = float(row["units_consumed"])
        records.append(features)

    return pd.DataFrame(records)


# ---------------------------------------------------------------------------
# 4.2.2 / 4.2.3 Model comparison
# ---------------------------------------------------------------------------

def _score(y_true, y_pred):
    return {
        "mae": round(float(mean_absolute_error(y_true, y_pred)), 3),
        "rmse": round(float(np.sqrt(mean_squared_error(y_true, y_pred))), 3),
    }


def _ets_forecast(values, horizon):
    """Holt-Winters when a full seasonal cycle exists, otherwise Holt trend-only."""
    if len(values) < MIN_TRAIN_ROWS_FOR_ETS:
        return None
    try:
        from statsmodels.tsa.holtwinters import ExponentialSmoothing

        seasonal = None
        seasonal_periods = None
        for period in (SEASONAL_PERIODS["monthly"], SEASONAL_PERIODS["yearly"]):
            if len(values) >= 2 * period:
                seasonal = "add"
                seasonal_periods = period
                break
        model = ExponentialSmoothing(
            list(values), trend="add", seasonal=seasonal, seasonal_periods=seasonal_periods
        ).fit(optimized=True)
        return [max(0.0, float(v)) for v in model.forecast(horizon)]
    except Exception as exc:
        print(f"[*] Exponential smoothing unavailable: {exc}")
        return None


def evaluate_models(df, item_names):
    """Compare seasonal-naive, exponential smoothing, and random forest on a holdout."""
    empty_details = {
        "monthly": {"mae": None, "rmse": None, "status": "N/A - insufficient history"},
        "yearly": {"mae": None, "rmse": None, "status": "N/A - insufficient history"},
        "carry_forward": {"mae": None, "rmse": None, "status": "N/A - insufficient history"},
    }
    empty_result = {
        "test_period": {"start": None, "end": None, "train_rows": 0, "test_rows": 0},
        "baseline": None,
        "baseline_details": empty_details,
        "model_comparison": [],
        "discussion": (
            "No usable consumption history was available; the seasonal-naive baseline "
            "was retained as the cold-start fallback (Section 3.4.3). At least two "
            "monthly cycles (60 daily observations per item) are needed before monthly "
            "seasonal-naive can be evaluated, and at least 730 daily observations per "
            "item before yearly seasonal-naive can be evaluated."
        ),
        "selected_model": "Seasonal-naive baseline (cold-start carry-forward)",
        "selected_metrics": {"mae": None, "rmse": None, "r2Score": None},
        "rf_model": None,
        "rf_feature_cols": feature_columns(item_names),
    }

    if df.empty:
        return empty_result

    work = df.copy()
    work["consumption_date"] = pd.to_datetime(work["consumption_date"]).dt.date
    dates = sorted(work["consumption_date"].unique())
    if len(dates) < 2:
        return empty_result

    split_index = max(1, int(len(dates) * (1 - TEST_FRACTION)))
    split_index = min(split_index, len(dates) - 1)
    train_dates, test_dates = dates[:split_index], dates[split_index:]
    train = work[work["consumption_date"].isin(train_dates)].sort_values(
        ["item_name", "consumption_date"]
    )
    test = work[work["consumption_date"].isin(test_dates)].sort_values(
        ["item_name", "consumption_date"]
    )
    y_test = test[TARGET_VARIABLE].tolist()

    def carry_forward(row):
        prior = train[
            (train["item_name"] == row["item_name"])
            & (train["consumption_date"] < row["consumption_date"])
        ]
        if not prior.empty:
            return float(prior.iloc[-1][TARGET_VARIABLE])
        return float(train[TARGET_VARIABLE].mean()) if not train.empty else 0.0

    def seasonal_prediction(row, lag, tolerance):
        target_date = row["consumption_date"] - timedelta(days=lag)
        candidates = train[
            (train["item_name"] == row["item_name"])
            & (train["consumption_date"] <= target_date)
        ]
        if candidates.empty:
            return None
        nearest = candidates.iloc[-1]
        if abs((nearest["consumption_date"] - target_date).days) > tolerance:
            return None
        return float(nearest[TARGET_VARIABLE])

    def evaluate_seasonal(period_key):
        lag = SEASONAL_PERIODS[period_key]
        tolerance = SEASONAL_TOLERANCE_DAYS[period_key]
        values = [seasonal_prediction(row, lag, tolerance) for _, row in test.iterrows()]
        usable = sum(value is not None for value in values)
        required = max(1, math.ceil(0.8 * len(test)))
        if usable < required or train.empty:
            return None, f"N/A - only {usable}/{len(test)} test rows had a prior {period_key} observation"
        filled = [
            value if value is not None else carry_forward(row)
            for (_, row), value in zip(test.iterrows(), values)
        ]
        return _score(y_test, filled), f"Evaluated with {usable}/{len(test)} matched test rows"

    monthly_result, monthly_note = evaluate_seasonal("monthly")
    yearly_result, yearly_note = evaluate_seasonal("yearly")
    carry_result = _score(y_test, [carry_forward(row) for _, row in test.iterrows()])

    baseline_details = {
        "monthly": {**(monthly_result or {"mae": None, "rmse": None}), "status": monthly_note},
        "yearly": {**(yearly_result or {"mae": None, "rmse": None}), "status": yearly_note},
        "carry_forward": {**carry_result, "status": "Evaluated (cold-start fallback)"},
    }

    if monthly_result:
        baseline, baseline_period = monthly_result, "monthly (30-day lag)"
    elif yearly_result:
        baseline, baseline_period = yearly_result, "yearly (365-day lag)"
    else:
        baseline, baseline_period = carry_result, "cold-start carry-forward (monthly/yearly unavailable)"

    # Exponential smoothing per item, fitted on the training window only.
    ets_predictions = []
    ets_iterators = {}
    ets_fallback_items = 0
    for _, row in test.iterrows():
        item = row["item_name"]
        if item not in ets_iterators:
            item_test = test[test["item_name"] == item]
            item_train = train[train["item_name"] == item]
            values = item_train[TARGET_VARIABLE].tolist()
            forecast = _ets_forecast(values, len(item_test))
            if forecast is None:
                ets_fallback_items += 1
                forecast = [
                    carry_forward(test_row) for _, test_row in item_test.iterrows()
                ]
            ets_iterators[item] = iter(forecast)
        ets_predictions.append(next(ets_iterators[item]))

    ets_result = _score(y_test, ets_predictions)
    ets_note = "Holt-Winters" if ets_fallback_items == 0 else (
        f"Holt trend-only/carry-forward fallback used for {ets_fallback_items} cold-start item(s)"
    )

    # Random forest regression with strictly past-only features.
    rf_model = None
    rf_result = None
    rf_note = f"Requires at least {MIN_TRAIN_ROWS_FOR_RF} training rows (have {len(train)})"
    if len(train) >= MIN_TRAIN_ROWS_FOR_RF:
        cols = feature_columns(item_names)
        X_train = engineer_features(train, train, item_names)[cols]
        X_test = engineer_features(test, train, item_names)[cols]
        rf_model = RandomForestRegressor(n_estimators=100, max_depth=8, random_state=42)
        rf_model.fit(X_train, train[TARGET_VARIABLE])
        rf_result = _score(y_test, rf_model.predict(X_test))
        rf_note = f"Evaluated on {len(test)} chronological test rows"

    def comparison_row(name, result, note, is_baseline=False):
        if result is None:
            return {
                "model": name,
                "mae": None,
                "rmse": None,
                "improved_vs_baseline": None,
                "mae_reduction_pct": None,
                "rmse_reduction_pct": None,
                "status": "N/A",
                "note": note,
            }
        improved = (
            not is_baseline
            and baseline is not None
            and result["mae"] < baseline["mae"]
            and result["rmse"] < baseline["rmse"]
        )
        mae_reduction = (
            round(100.0 * (baseline["mae"] - result["mae"]) / baseline["mae"], 1)
            if not is_baseline and baseline and baseline["mae"] > 0 else None
        )
        rmse_reduction = (
            round(100.0 * (baseline["rmse"] - result["rmse"]) / baseline["rmse"], 1)
            if not is_baseline and baseline and baseline["rmse"] > 0 else None
        )
        return {
            "model": name,
            "mae": result["mae"],
            "rmse": result["rmse"],
            "improved_vs_baseline": None if is_baseline else improved,
            "mae_reduction_pct": mae_reduction,
            "rmse_reduction_pct": rmse_reduction,
            "status": "Evaluated",
            "note": note,
        }

    comparison = [
        comparison_row("Seasonal-naive baseline", baseline, f"Period used: {baseline_period}", True),
        comparison_row("Exponential smoothing", ets_result, ets_note),
        comparison_row("Random forest regression", rf_result, rf_note),
    ]

    winners = [
        row for row in comparison[1:]
        if row["improved_vs_baseline"] is True
    ]
    if winners:
        best = min(winners, key=lambda row: row["mae"])
        discussion = (
            f"{best['model']} outperformed the seasonal-naive baseline on the "
            f"chronological test period, reducing MAE from {baseline['mae']} to "
            f"{best['mae']} units ({best['mae_reduction_pct']}%) and RMSE from "
            f"{baseline['rmse']} to {best['rmse']} units ({best['rmse_reduction_pct']}%). "
            "This model was therefore selected for the forecasting module."
        )
        selected_model = best["model"]
        selected_metrics = {
            "mae": best["mae"],
            "rmse": best["rmse"],
            "r2Score": None,
        }
    else:
        evaluated_challengers = [row for row in comparison[1:] if row["status"] == "Evaluated"]
        unevaluated_challengers = [row for row in comparison[1:] if row["status"] != "Evaluated"]
        if evaluated_challengers:
            compared_names = " and ".join(row["model"] for row in evaluated_challengers)
            result_sentence = (
                f"{compared_names} did not reduce both MAE and RMSE versus the "
                f"seasonal-naive baseline ({baseline['mae']} MAE, {baseline['rmse']} RMSE)."
            )
        else:
            result_sentence = (
                "No challenger model could be evaluated against the seasonal-naive "
                f"baseline ({baseline['mae']} MAE, {baseline['rmse']} RMSE)."
            )
        if unevaluated_challengers:
            result_sentence += " " + ", ".join(
                row["model"] for row in unevaluated_challengers
            ) + " was not evaluated because of insufficient history."
        discussion = (
            f"{result_sentence} The baseline was therefore retained per Section "
            f"3.4.3. The cleaned history contains only {len(work)} item-day records "
            f"spanning {len(dates)} calendar days, which is shorter than one monthly "
            "(30-day) seasonal cycle and far shorter than a yearly (365-day) cycle. "
            "Reliable monthly seasonal-naive evaluation needs at least 60 daily "
            "observations per item (two complete cycles), yearly evaluation needs at "
            f"least {2 * SEASONAL_PERIODS['yearly']} daily observations per item, and "
            f"random forest needs at least {MIN_TRAIN_ROWS_FOR_RF} item-day records per "
            "item with lag-14 history. Accuracy claims are withheld until Table 4.4 "
            "shows a model beating the baseline."
        )
        selected_model = f"Seasonal-naive baseline ({baseline_period})"
        selected_metrics = {"mae": baseline["mae"], "rmse": baseline["rmse"], "r2Score": None}

    return {
        "test_period": {
            "start": test_dates[0].isoformat(),
            "end": test_dates[-1].isoformat(),
            "train_rows": int(len(train)),
            "test_rows": int(len(test)),
        },
        "baseline": {"name": "Seasonal-naive", "period": baseline_period, **baseline},
        "baseline_details": baseline_details,
        "model_comparison": comparison,
        "discussion": discussion,
        "selected_model": selected_model,
        "selected_metrics": selected_metrics,
        "rf_model": rf_model,
        "rf_feature_cols": feature_columns(item_names),
        "data_needed": {
            "monthly_seasonal_naive_days_per_item": 2 * SEASONAL_PERIODS["monthly"],
            "yearly_seasonal_naive_days_per_item": 2 * SEASONAL_PERIODS["yearly"],
            "random_forest_min_item_day_records": MIN_TRAIN_ROWS_FOR_RF,
            "exponential_smoothing_min_item_day_records": MIN_TRAIN_ROWS_FOR_ETS,
        },
    }


# ---------------------------------------------------------------------------
# Forward projection using the model selected in Table 4.4
# ---------------------------------------------------------------------------

def project_daily_demand(item_name, df, evaluation, item_names, days=30):
    """Project daily demand with the selected model; fall back to seasonal-naive."""
    series = df[df["item_name"] == item_name].sort_values("consumption_date")
    if series.empty:
        return [DEFAULT_BURN_RATE] * days

    dates = list(series["consumption_date"])
    values = [float(v) for v in series[TARGET_VARIABLE]]
    last_date = dates[-1]
    last_value = values[-1] or DEFAULT_BURN_RATE
    selected = evaluation["selected_model"]

    if selected == "Exponential smoothing":
        forecast = _ets_forecast(values, days)
        if forecast:
            return forecast

    if selected == "Random forest regression" and evaluation["rf_model"] is not None:
        cols = evaluation["rf_feature_cols"]
        model = evaluation["rf_model"]
        projected = []
        history = pd.DataFrame({
            "consumption_date": dates,
            "item_name": [item_name] * len(dates),
            TARGET_VARIABLE: values,
        })
        for step in range(1, days + 1):
            future_date = last_date + timedelta(days=step)
            row = pd.DataFrame([{
                "consumption_date": future_date,
                "item_name": item_name,
                TARGET_VARIABLE: 0.0,
            }])
            features = engineer_features(row, history, item_names)[cols]
            prediction = max(0.0, float(model.predict(features)[0]))
            projected.append(prediction)
            history = pd.concat([
                history,
                pd.DataFrame([{
                    "consumption_date": future_date,
                    "item_name": item_name,
                    TARGET_VARIABLE: prediction,
                }]),
            ], ignore_index=True)
        return projected

    # Seasonal-naive baseline: monthly -> yearly -> carry-forward.
    period = evaluation.get("baseline", {}).get("period", "")
    lag = None
    tolerance = 0
    if period.startswith("monthly"):
        lag, tolerance = SEASONAL_PERIODS["monthly"], SEASONAL_TOLERANCE_DAYS["monthly"]
    elif period.startswith("yearly"):
        lag, tolerance = SEASONAL_PERIODS["yearly"], SEASONAL_TOLERANCE_DAYS["yearly"]

    projected = []
    for step in range(1, days + 1):
        future_date = last_date + timedelta(days=step)
        value = None
        if lag:
            for hist_date, hist_value in zip(dates, values):
                delta = abs((hist_date - (future_date - timedelta(days=lag))).days)
                if delta <= tolerance:
                    value = hist_value
        projected.append(value if value is not None else last_value)
    return projected


# ---------------------------------------------------------------------------
# Main export
# ---------------------------------------------------------------------------

def main():
    raw_records, inventory_items = fetch_data()
    df, dataset_meta = clean_records(raw_records)
    item_names = sorted(
        {item.get("name") for item in inventory_items if item.get("name")}
        | (set(df["item_name"]) if not df.empty else set())
    )
    dataset_meta["input_variables"] = BASE_FEATURES + [
        f"item_{name}" for name in item_names
    ]

    print(f"[+] Raw records: {dataset_meta['raw_record_count']}")
    print(f"[+] Retained records: {dataset_meta['retained_record_count']}")
    print(f"[+] Excluded/consolidated: {dataset_meta['excluded_record_count']} ({dataset_meta['excluded_percentage']}%)")

    evaluation = evaluate_models(df, item_names)
    print("\n--- Table 4.4: Forecast Accuracy ---")
    for row in evaluation["model_comparison"]:
        if row["mae"] is None:
            print(f" • {row['model']:<28} | {row['note']}")
        else:
            improved = row["improved_vs_baseline"]
            improved_text = "baseline" if improved is None else str(improved)
            print(
                f" • {row['model']:<28} | MAE {row['mae']:>6} | RMSE {row['rmse']:>6} | "
                f"Improved: {improved_text}"
            )
    print(f"[+] Selected: {evaluation['selected_model']}")

    if evaluation["rf_model"] is not None:
        os.makedirs("models", exist_ok=True)
        joblib.dump(
            {
                "model": evaluation["rf_model"],
                "feature_cols": evaluation["rf_feature_cols"],
                "selected_model": evaluation["selected_model"],
            },
            "models/demand_forecast_model.joblib",
        )
        print("[+] Model artifact saved to models/demand_forecast_model.joblib")

    today = datetime.now()
    forecast_results = []
    for item in inventory_items:
        name = item["name"]
        current_stock = int(item.get("stock", 0))
        min_stock = int(item.get("minimum_stock", 50))
        unit = item.get("unit", "doses")
        exp_date_str = str(item.get("expiration_date", "2027-12-31"))

        projections = project_daily_demand(name, df, evaluation, item_names, days=30)
        predicted_daily = max(DEFAULT_BURN_RATE, round(float(np.mean(projections)), 1))
        predicted_30d = int(round(predicted_daily * 30))
        days_remaining = int(round(current_stock / predicted_daily)) if predicted_daily > 0 else 999

        try:
            exp_date = datetime.strptime(exp_date_str[:10], "%Y-%m-%d")
            days_to_exp = (exp_date - today).days
        except Exception:
            days_to_exp = 365
        expiring_before_stockout = days_to_exp < days_remaining
        recommended_reorder = max(0, int(round((predicted_daily * 45) - current_stock)))

        all_projections = []
        simulated_remaining_stock = current_stock
        is_rabies_item = "rabies" in name.lower()
        for offset in range(1, 13):
            proj_date = today + timedelta(days=30 * offset)
            month_number = proj_date.month
            if month_number == 3 and is_rabies_item:
                season_factor, season_note = 2.1, "March Rabies Month Surge (2.1x)"
            elif month_number == 3:
                season_factor, season_note = 1.2, "City-wide Outreach Campaign"
            elif month_number in (7, 8):
                season_factor, season_note = 1.15, "Rainy Season Peak"
            else:
                season_factor, season_note = 1.0, "Baseline Routine Care"

            projected_demand = int(round(predicted_daily * 30 * season_factor))
            needed_reorder = max(0, projected_demand - max(0, simulated_remaining_stock))
            simulated_remaining_stock = max(0, simulated_remaining_stock - projected_demand)
            all_projections.append({
                "month": proj_date.strftime("%b %Y"),
                "projectedDemand": projected_demand,
                "seasonFactor": season_note,
                "multiplier": season_factor,
                "projectedEndStock": simulated_remaining_stock,
                "suggestedProcurement": needed_reorder,
            })

        monthly_projections = all_projections[:4]
        yearly_projections = all_projections

        if days_remaining <= 14 or current_stock <= min_stock:
            urgency = "CRITICAL"
        elif days_remaining <= 30:
            urgency = "WARNING"
        else:
            urgency = "HEALTHY"

        forecast_results.append({
            "itemId": item.get("id"),
            "name": name,
            "category": item.get("category", "General"),
            "currentStock": current_stock,
            "unit": unit,
            "minimumStock": min_stock,
            "predictedDailyDemand": predicted_daily,
            "predicted30DayDemand": predicted_30d,
            "daysUntilStockout": days_remaining,
            "recommendedReorder": recommended_reorder,
            "expirationDate": exp_date_str[:10],
            "daysToExpiration": days_to_exp,
            "isAtRiskOfExpiring": expiring_before_stockout,
            "urgency": urgency,
            "monthlyProjections": monthly_projections,
            "yearlyProjections": yearly_projections,
            "updatedAt": datetime.now().isoformat(),
        })

    selected_metrics = evaluation["selected_metrics"]
    payload = {
        "model": evaluation["selected_model"],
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
            "discussion": evaluation["discussion"],
            "data_needed": evaluation["data_needed"],
            "selected_model": evaluation["selected_model"],
        },
        "forecasts": forecast_results,
    }

    os.makedirs("src/data", exist_ok=True)
    output_path = "src/data/inventory-forecast.json"
    with open(output_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2)
    print(f"\n[+] Exported forecast and paper tables to: {output_path}")


if __name__ == "__main__":
    main()

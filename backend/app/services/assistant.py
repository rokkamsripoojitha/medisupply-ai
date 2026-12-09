"""Contextual grounded MediSupply AI Assistant service.

Answers natural-language supply-chain questions strictly from live SQLite records
and deterministic prediction/optimization engines. Supports optional environment-
configured OpenAI-compatible LLM summarization over grounded facts without ever
inventing records or pretending an external LLM ran when none is configured.
"""

import json
import re
from typing import Any
import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Facility, Medicine
from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import compute_stockout_assessments
from app.services.procurement import compute_procurement_recommendations
from app.services.redistribution import compute_redistribution_recommendations
from app.services.simulation import run_what_if_simulation


def _match_medicine(question: str, medicines: list[Medicine]) -> Medicine | None:
    q = question.lower()
    for m in medicines:
        tokens = [m.name.lower(), m.generic_name.lower(), m.sku.lower()]
        first_word = m.generic_name.lower().split()[0]
        if any(t in q for t in tokens) or (len(first_word) >= 4 and first_word in q):
            return m
    # Common synonym support
    if "paracetamol" in q or "acetaminophen" in q:
        return None
    return None


def _match_facility(question: str, facilities: list[Facility]) -> Facility | None:
    q = question.lower()
    for f in facilities:
        short_tokens = [w.lower() for w in f.name.split() if len(w) >= 5]
        if f.name.lower() in q or f.code.lower() in q:
            return f
        if sum(1 for t in short_tokens if t in q) >= 1:
            return f
    return None


def _extract_percentage(question: str) -> float | None:
    match = re.search(r"(\d+(?:\.\d+)?)\s*%", question)
    if match:
        return float(match.group(1))
    return None


def _build_grounded_response(
    db: Session,
    *,
    question: str,
    context_medicine_id: int | None = None,
    context_facility_id: int | None = None,
) -> dict[str, Any]:
    """Resolve intent and build a structured, strictly grounded supply-chain answer."""
    facilities = list(db.scalars(select(Facility)))
    medicines = list(db.scalars(select(Medicine).where(Medicine.is_archived.is_(False))))
    fac_by_id = {f.id: f for f in facilities}
    med_by_id = {m.id: m for m in medicines}

    matched_med = _match_medicine(question, medicines)
    matched_fac = _match_facility(question, facilities)

    # Carry forward conversation context for follow-up questions ("this medicine", "why is it critical")
    q_lower = question.lower()
    resolved_med = matched_med or (
        med_by_id.get(context_medicine_id)
        if any(p in q_lower for p in ["this medicine", "that medicine", "it", "same"])
        and context_medicine_id
        else None
    )
    resolved_fac = matched_fac or (
        fac_by_id.get(context_facility_id)
        if any(p in q_lower for p in ["this facility", "this hospital", "there"])
        and context_facility_id
        else None
    )

    assessments = compute_stockout_assessments(db)
    expiry_report = compute_expiry_intelligence(
        db, max_days=3650, precomputed_assessments=assessments
    )
    redist_recs = compute_redistribution_recommendations(
        db, precomputed_assessments=assessments, precomputed_expiry=expiry_report
    )
    proc_recs = compute_procurement_recommendations(
        db, precomputed_assessments=assessments, precomputed_redist=redist_recs
    )

    observed_data: list[str] = []
    calculated_predictions: list[str] = []
    proposed_actions: list[dict[str, str]] = []
    answer = ""

    # 1. What-If Simulation question ("what happens if demand increases by 20%?")
    pct = _extract_percentage(question)
    if ("what if" in q_lower or "what happens" in q_lower or "increase" in q_lower or "decrease" in q_lower or "surge" in q_lower or "delay" in q_lower) and (
        pct is not None or "demand" in q_lower or "delay" in q_lower
    ):
        if "decrease" in q_lower or "drop" in q_lower:
            mult = max(0.3, 1.0 - ((pct or 20.0) / 100.0))
        elif pct is not None:
            mult = 1.0 + (pct / 100.0)
        else:
            mult = 1.25
        lead_delta = 5 if "delay" in q_lower else 0
        sim = run_what_if_simulation(
            db,
            demand_multiplier=round(mult, 2),
            lead_time_delta_days=lead_delta,
            horizon_days=30,
            enable_redistribution=True,
        )
        b, s = sim["baseline"], sim["simulated"]
        answer = (
            f"Simulated a {mult:.2f}x demand scenario"
            + (f" with +{lead_delta}d supplier delay" if lead_delta else "")
            + f": critical stockout lines shift from {b['critical_stockouts']} to {s['critical_stockouts']}, "
            f"network daily demand changes from {b['daily_network_demand']:.1f} to {s['daily_network_demand']:.1f} units/day, "
            f"and 30-day emergency procurement need reaches ${s['emergency_procurement_cost']:,.2f}. "
            "No actual inventory records were changed."
        )
        observed_data.append(
            f"Current baseline usable stock: {b['total_usable_stock']:,} units across {len(facilities)} facilities."
        )
        calculated_predictions.append(
            f"Baseline critical lines: {b['critical_stockouts']} -> Simulated critical lines: {s['critical_stockouts']}."
        )
        calculated_predictions.append(
            f"Projected 30-day deficit: {s['projected_horizon_deficit_units']:,} units; estimated emergency cost: ${s['emergency_procurement_cost']:,.2f}."
        )
        proposed_actions.append(
            {"label": "Open What-If Simulator", "route": "/simulation"}
        )

    # 2. Question asks about an unknown / unstocked medicine (e.g., paracetamol if not in DB)
    elif ("excess" in q_lower or "available" in q_lower or "supply" in q_lower or "stock" in q_lower) and (
        "paracetamol" in q_lower or "acetaminophen" in q_lower
    ) and resolved_med is None:
        available_names = ", ".join(m.name for m in medicines[:6])
        answer = (
            "I could not find Paracetamol / Acetaminophen in the current MediSupply AI medicine catalog. "
            f"Currently tracked medicines include {available_names}, and {len(medicines) - 6} more. "
            "You can add Paracetamol anytime from the Facility Inventory page."
        )
        observed_data.append(
            f"Searched {len(medicines)} active medicines in SQLite: 0 matches for Paracetamol."
        )
        proposed_actions.append({"label": "Add Medicine in Inventory", "route": "/inventory"})

    # 3. Specific Medicine Query (e.g. "Why is this medicine marked critical?" or "Can another hospital supply this?")
    elif resolved_med is not None:
        med_rows = [a for a in assessments if a["medicine_id"] == resolved_med.id]
        if resolved_fac is not None:
            med_rows = [a for a in med_rows if a["facility_id"] == resolved_fac.id] or med_rows
        med_rows.sort(key=lambda x: x["days_of_supply"])
        med_redist = [r for r in redist_recs if r["medicine_id"] == resolved_med.id]
        med_proc = [p for p in proc_recs if p["medicine_id"] == resolved_med.id]

        critical_rows = [r for r in med_rows if r["risk_level"] in ("critical", "high")]
        surplus_rows = [r for r in med_rows if r["days_of_supply"] >= 20]

        if "supply" in q_lower or "another hospital" in q_lower or "redistribut" in q_lower or "excess" in q_lower:
            if med_redist:
                top_r = med_redist[0]
                answer = (
                    f"Yes — {top_r['source_facility_name']} can transfer {top_r['recommended_quantity']:,} "
                    f"{resolved_med.unit_of_measure} of {resolved_med.name} (Lot {top_r['lot_number']}) to "
                    f"{top_r['target_facility_name']} ({top_r['distance_km']} km, {top_r['transit_days']}d transit). "
                    f"After transfer, the source retains {top_r['source_dos_after']:.1f} days of supply safely above its safety buffer."
                )
                proposed_actions.append(
                    {"label": "Review & Approve Transfer", "route": "/redistribution"}
                )
            elif surplus_rows:
                best = surplus_rows[-1]
                answer = (
                    f"{best['facility_name']} holds {best['usable_stock']:,} {resolved_med.unit_of_measure} "
                    f"({best['days_of_supply']:.1f} days of coverage), though no automated transfer was flagged "
                    "(either cold-chain or remaining shelf-life constraints apply)."
                )
            else:
                answer = (
                    f"No facility currently holds transferable surplus of {resolved_med.name} above its safety buffer. "
                    "External supplier procurement is recommended instead."
                )
                proposed_actions.append(
                    {"label": "Plan Supplier Procurement", "route": "/procurement"}
                )
        elif critical_rows:
            worst = critical_rows[0]
            answer = (
                f"{resolved_med.name} is marked {worst['risk_level'].upper()} at {worst['facility_name']} because "
                f"usable stock ({worst['usable_stock']:,} {resolved_med.unit_of_measure}) covers only "
                f"{worst['days_of_supply']:.1f} days at {worst['forecast_daily_demand']:.1f}/day usage, "
                f"which is shorter than the {worst['lead_time_days']}-day supplier lead time."
            )
            if med_redist:
                proposed_actions.append(
                    {"label": "Execute Redistribution Transfer", "route": "/redistribution"}
                )
            if med_proc:
                proposed_actions.append(
                    {"label": "Place Urgent Purchase Order", "route": "/procurement"}
                )
        else:
            total_u = sum(r["usable_stock"] for r in med_rows)
            answer = (
                f"{resolved_med.name} is currently healthy across {len(med_rows)} stocking facilities "
                f"with {total_u:,} total usable {resolved_med.unit_of_measure}."
            )

        for r in med_rows[:3]:
            observed_data.append(
                f"{r['facility_name']}: {r['usable_stock']:,} {r['unit_of_measure']} usable ({r['days_of_supply']:.1f}d coverage, {r['risk_level']})."
            )
        if med_redist:
            calculated_predictions.append(
                f"{len(med_redist)} feasible redistribution match(es) available for {resolved_med.name}."
            )
        proposed_actions.append(
            {
                "label": f"Open {resolved_med.name} Profile",
                "route": f"/medicines/{resolved_med.id}",
            }
        )

    # 4. Expiry questions
    elif "expir" in q_lower or "waste" in q_lower:
        exp_items = [
            i
            for i in expiry_report["items"]
            if i["projected_waste_units"] > 0 and i["days_to_expiry"] <= 60
        ]
        expired = [i for i in expiry_report["items"] if i["bucket"] == "expired"]
        if exp_items:
            top = exp_items[:3]
            total_risk = sum(i["value_at_risk"] for i in exp_items)
            answer = (
                f"There are {len(exp_items)} batch(es) with projected expiry waste totaling ${total_risk:,.2f} within 60 days "
                f"(including {len(expired)} already-expired batch requiring write-off). "
                f"Highest priority: {top[0]['medicine_name']} Lot {top[0]['lot_number']} at {top[0]['facility_name']} "
                f"({top[0]['projected_waste_units']} units at risk, {top[0]['days_to_expiry']}d left)."
            )
            for item in top:
                observed_data.append(
                    f"Lot {item['lot_number']} ({item['medicine_name']} at {item['facility_name']}): expires in {item['days_to_expiry']}d."
                )
                calculated_predictions.append(
                    f"FEFO projects {item['projected_waste_units']} unconsumed units (${item['value_at_risk']:,.2f} waste)."
                )
        else:
            answer = "No batches within the next 60 days are projected to go to waste under current FEFO consumption."
        proposed_actions.append({"label": "Open Expiry Intelligence", "route": "/expiry"})
        proposed_actions.append({"label": "Rescue via Redistribution", "route": "/redistribution"})

    # 5. Urgent Procurement question
    elif "procure" in q_lower or "order" in q_lower or "buy" in q_lower:
        emergency = [p for p in proc_recs if p["urgency"] == "emergency"]
        if proc_recs:
            top = proc_recs[:3]
            total_spend = sum(p["estimated_total_cost"] for p in proc_recs)
            answer = (
                f"{len(proc_recs)} purchase order(s) are recommended (total estimated cost ${total_spend:,.2f}), "
                f"with {len(emergency)} marked EMERGENCY. Top priority: order {top[0]['recommended_quantity']:,} "
                f"{top[0]['unit_of_measure']} of {top[0]['medicine_name']} for {top[0]['facility_name']} "
                f"from {top[0]['supplier_name']} (${top[0]['estimated_total_cost']:,.2f})."
            )
            for p in top:
                calculated_predictions.append(
                    f"{p['facility_name']} · {p['medicine_name']}: order {p['recommended_quantity']} ({p['urgency'].upper()}, ${p['estimated_total_cost']:,.2f})."
                )
        else:
            answer = "All facilities currently meet reorder targets; no urgent purchase orders are required."
        proposed_actions.append({"label": "Open Procurement Planner", "route": "/procurement"})

    # 6. Facilities needing immediate attention
    elif "facilit" in q_lower or "hospital" in q_lower or "clinic" in q_lower:
        fac_crit: dict[str, int] = {}
        for a in assessments:
            if a["risk_level"] == "critical":
                fac_crit[a["facility_name"]] = fac_crit.get(a["facility_name"], 0) + 1
        ranked = sorted(fac_crit.items(), key=lambda x: -x[1])
        if ranked:
            summary_list = "; ".join(f"{name} ({cnt} critical)" for name, cnt in ranked[:4])
            answer = f"Facilities needing immediate attention right now: {summary_list}."
            for name, cnt in ranked[:4]:
                observed_data.append(f"{name}: {cnt} medicine line(s) below supplier lead time.")
        else:
            answer = "No facilities currently have critical stockout alerts."
        proposed_actions.append({"label": "Compare Facilities", "route": "/network"})

    # 7. Default: Stockout / Today's Risks / Supply-Chain Situation Summary
    else:
        crit = [a for a in assessments if a["risk_level"] == "critical"]
        exp_waste = sum(i["value_at_risk"] for i in expiry_report["items"] if i["projected_waste_units"] > 0)
        top_crit = crit[:3]
        if top_crit:
            examples = "; ".join(
                f"{a['medicine_name']} at {a['facility_name']} ({a['days_of_supply']:.1f}d left vs {a['lead_time_days']}d lead)"
                for a in top_crit
            )
            answer = (
                f"Network summary: {len(crit)} medicine line(s) are at CRITICAL stockout risk this week, "
                f"${exp_waste:,.2f} is at risk of expiry waste within 60 days, and {len(redist_recs)} smart "
                f"redistribution transfers are ready. Most urgent shortages: {examples}."
            )
            for a in top_crit:
                observed_data.append(
                    f"{a['facility_name']} holds {a['usable_stock']:,} {a['unit_of_measure']} of {a['medicine_name']}."
                )
                calculated_predictions.append(
                    f"Projected to run out in ~{a['days_of_supply']:.1f} days (supplier lead time is {a['lead_time_days']} days)."
                )
        else:
            answer = (
                f"Network supply is stable with 0 critical stockouts, ${exp_waste:,.2f} in 60-day expiry risk, "
                f"and {len(redist_recs)} optimization transfers available."
            )
        proposed_actions.extend(
            [
                {"label": "View Stockout Alerts", "route": "/stockouts"},
                {"label": "Review Smart Redistribution", "route": "/redistribution"},
                {"label": "Open Procurement Planner", "route": "/procurement"},
            ]
        )

    return {
        "answer": answer,
        "engine_mode": "deterministic_grounded",
        "observed_data": observed_data[:5],
        "calculated_predictions": calculated_predictions[:5],
        "proposed_actions": proposed_actions[:4],
        "context": {
            "medicine_id": resolved_med.id if resolved_med else context_medicine_id,
            "medicine_name": resolved_med.name if resolved_med else None,
            "facility_id": resolved_fac.id if resolved_fac else context_facility_id,
            "facility_name": resolved_fac.name if resolved_fac else None,
        },
        "disclaimer": (
            "Answers are computed directly from live database inventory records and transparent "
            "forecasting rules. No actions are executed without explicit authorized approval."
        ),
    }


def answer_supply_question(
    db: Session,
    *,
    question: str,
    context_medicine_id: int | None = None,
    context_facility_id: int | None = None,
) -> dict[str, Any]:
    """Answer user supply-chain question using grounded analytics (plus optional env-configured LLM)."""
    grounded = _build_grounded_response(
        db,
        question=question,
        context_medicine_id=context_medicine_id,
        context_facility_id=context_facility_id,
    )

    settings = get_settings()
    if settings.has_external_llm:
        try:
            prompt_payload = {
                "question": question,
                "observed_data": grounded["observed_data"],
                "calculated_predictions": grounded["calculated_predictions"],
                "baseline_summary": grounded["answer"],
            }
            resp = httpx.post(
                f"{settings.llm_base_url.rstrip('/')}/chat/completions",
                headers={
                    "Authorization": f"Bearer {settings.llm_api_key.strip()}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": settings.llm_model,
                    "temperature": 0.2,
                    "messages": [
                        {
                            "role": "system",
                            "content": (
                                "You are MediSupply AI Assistant. Summarize ONLY the provided grounded facts "
                                "and predictions in clear, plain hospital language. Never invent quantities, "
                                "dates, medicines, or completed actions."
                            ),
                        },
                        {"role": "user", "content": json.dumps(prompt_payload)},
                    ],
                },
                timeout=8.0,
            )
            if resp.status_code == 200:
                content = resp.json()["choices"][0]["message"]["content"].strip()
                if content:
                    grounded["answer"] = content
                    grounded["engine_mode"] = "external_llm_grounded"
        except Exception:
            # Gracefully fall back to deterministic grounded response
            pass

    return grounded

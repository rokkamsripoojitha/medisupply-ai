"""Explainable AI (XAI) payload builders for transparent supply-chain decisions."""

from typing import Any


def build_explanation(
    *,
    summary: str,
    confidence_score: int,
    drivers: list[dict[str, Any]],
    calculations: dict[str, Any],
    counterfactual: str,
) -> dict[str, Any]:
    """Construct a standardized Explainable AI object."""
    clamped_confidence = max(40, min(99, int(round(confidence_score))))
    return {
        "summary": summary,
        "confidence_score": clamped_confidence,
        "drivers": drivers,
        "calculations": calculations,
        "counterfactual": counterfactual,
    }


def compute_confidence(
    *,
    history_days: int,
    cv: float,
    has_active_batches: bool = True,
) -> int:
    """Compute transparent 0-100 confidence score from data coverage and demand stability."""
    coverage_score = min(1.0, history_days / 30.0) * 45.0
    stability_score = max(0.0, 1.0 - min(1.0, cv)) * 45.0
    inventory_bonus = 9.0 if has_active_batches else 2.0
    return int(round(min(98.0, max(52.0, coverage_score + stability_score + inventory_bonus))))

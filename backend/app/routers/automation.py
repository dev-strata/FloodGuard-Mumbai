from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from app.services.automation import SUPPORTED_AUTOMATION_EVENTS, outbox_store
from app.services.security import require_automation_service, require_civic_operator

router = APIRouter(prefix="/api", tags=["automation"])


class AckEventBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["delivered", "failed", "retry_waiting", "pending", "dead_letter"] = "delivered"
    error: str | None = Field(default=None, max_length=300)


class ClaimBatchBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workerId: str = Field(default="n8n_poller", min_length=1, max_length=120)
    limit: int = Field(default=20, ge=1, le=100)
    leaseSeconds: int = Field(default=60, ge=10, le=600)


@router.get("/automation/outbox", dependencies=[Depends(require_automation_service)])
async def list_outbox_events(
    status_filter: Literal["pending", "processing", "retry_waiting", "delivered", "dead_letter", "failed", "all"] = Query(
        default="pending", alias="status"
    ),
    due_only: bool = Query(default=False, alias="dueOnly"),
    limit: int = Query(default=50, ge=1, le=200),
):
    """
    Authenticated pull/observability endpoint for external n8n workflows.
    Returns idempotent event envelopes (`eventKey`) + summary counts without PII.
    """
    return {
        "supportedEvents": sorted(SUPPORTED_AUTOMATION_EVENTS),
        "summary": outbox_store.summary_counts(),
        "events": outbox_store.list_events(status_filter=status_filter, limit=limit, due_only=due_only),
    }


@router.post("/automation/outbox/claim", dependencies=[Depends(require_automation_service)])
async def claim_outbox_batch(body: ClaimBatchBody):
    """
    Atomically claim/lease due pending, retry_waiting, and expired-lease events for multi-worker safety.
    """
    claimed = outbox_store.claim_due_events(
        worker_id=body.workerId,
        limit=body.limit,
        lease_seconds=body.leaseSeconds,
    )
    return {"claimedCount": len(claimed), "events": claimed}


@router.post("/automation/outbox/{event_id}/ack", dependencies=[Depends(require_automation_service)])
async def ack_outbox_event(event_id: str, body: AckEventBody):
    updated = outbox_store.mark_delivery(event_id, status_val=body.status, error_note=body.error)
    if not updated:
        raise HTTPException(status_code=404, detail="Outbox event not found")
    return {"event": updated}


@router.post("/automation/outbox/dispatch", dependencies=[Depends(require_automation_service)])
async def trigger_outbox_dispatch(limit: int = Query(default=20, ge=1, le=100)):
    return await outbox_store.dispatch_pending_to_webhook(limit=limit)


@router.get("/admin/outbox", dependencies=[Depends(require_civic_operator)])
async def operator_inspect_outbox(
    status_filter: Literal["pending", "processing", "retry_waiting", "delivered", "dead_letter", "failed", "all"] = Query(
        default="all", alias="status"
    ),
    limit: int = Query(default=80, ge=1, le=200),
):
    """
    Operator-restricted (require_operator) observability endpoint to inspect pending,
    processing, retry_waiting, delivered, and dead-lettered automation events.
    """
    return {
        "summary": outbox_store.summary_counts(),
        "events": outbox_store.list_events(status_filter=status_filter, limit=limit),
    }

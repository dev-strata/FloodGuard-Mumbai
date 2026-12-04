from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.services.notifications import notification_store
from app.services.security import (
    NOTIFY_COOKIE_NAME,
    cookie_security_params,
    mint_notify_client_token,
    rate_limit_notifications,
    renew_notify_client_token,
    require_automation_service,
    require_citizen_user,
    require_civic_operator,
    require_operator,
    resolve_notify_client,
)
from app.services.storage_utils import DatabasePersistenceError

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


class PreferencesBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notificationsEnabled: bool | None = None
    pushEnabled: bool | None = None
    subscribedWards: list[str] | None = Field(default=None, max_length=30)
    enabledCategories: list[str] | None = Field(default=None, max_length=10)


class RegisterDeviceBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expoPushToken: str = Field(..., min_length=12, max_length=256)
    platform: Literal["android", "ios"]
    appId: str = Field(default=settings.expo_expected_app_id, min_length=3, max_length=100)
    appVersion: str | None = Field(default=None, max_length=40)


class RevokeDeviceBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    deviceId: str | None = Field(default=None, max_length=64)


class ProcessOutboxEventBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    outboxEventId: str | None = Field(default=None, max_length=80)
    eventKey: str | None = Field(default=None, max_length=180)


# ----------------------------------------------------------------------
# Citizen Notification Client Identity, Preferences & Device Registration
# ----------------------------------------------------------------------
@router.post("/session", dependencies=[Depends(require_citizen_user), Depends(rate_limit_notifications)])
async def ensure_notification_session(
    request: Request,
    response: Response,
    x_notify_client_token: str | None = Header(default=None, alias="X-Notify-Client-Token"),
    fg_notify_session: str | None = Cookie(default=None, alias=NOTIFY_COOKIE_NAME),
):
    """
    Issue or validate a dedicated citizen notification client credential (`fg_notify_session` cookie
    for browsers + signed `clientToken` for React Native clients). Separate from `fg_device_token`.
    """
    raw_token = x_notify_client_token or fg_notify_session
    renewed = renew_notify_client_token(raw_token) if raw_token else None
    if renewed:
        issued_token, client_hash = renewed
    else:
        issued_token, client_hash = mint_notify_client_token()

    sec = cookie_security_params(request)
    response.set_cookie(
        key=NOTIFY_COOKIE_NAME,
        value=issued_token,
        max_age=86400 * 90,
        httponly=True,
        samesite=str(sec["samesite"]),
        secure=bool(sec["secure"]),
        path="/",
    )
    status_info = notification_store.get_device_status(recipient_type="citizen_device", recipient_id=client_hash)
    return {
        "clientToken": issued_token,
        "registered": status_info["registered"],
        "activeDeviceCount": status_info["activeDeviceCount"],
        "devices": status_info["devices"],
        "preferences": status_info["preferences"],
    }


@router.get("/preferences", dependencies=[Depends(require_citizen_user)])
async def get_citizen_preferences(client_hash: str = Depends(resolve_notify_client)):
    return {"preferences": notification_store.get_preferences("citizen_device", client_hash)}


@router.put("/preferences", dependencies=[Depends(require_citizen_user), Depends(rate_limit_notifications)])
async def update_citizen_preferences(body: PreferencesBody, client_hash: str = Depends(resolve_notify_client)):
    try:
        prefs = notification_store.update_preferences(
            "citizen_device",
            client_hash,
            notifications_enabled=body.notificationsEnabled,
            push_enabled=body.pushEnabled,
            subscribed_wards=body.subscribedWards,
            enabled_categories=body.enabledCategories,
        )
        return {"preferences": prefs}
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.post("/devices/register", dependencies=[Depends(require_citizen_user), Depends(rate_limit_notifications)])
async def register_citizen_push_device(body: RegisterDeviceBody, client_hash: str = Depends(resolve_notify_client)):
    try:
        dev = notification_store.register_device(
            recipient_type="citizen_device",
            recipient_id=client_hash,
            expo_push_token=body.expoPushToken,
            platform=body.platform,
            app_id=body.appId,
            app_version=body.appVersion,
        )
        return {"device": dev, "registered": True}
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.post("/devices/revoke", dependencies=[Depends(require_citizen_user), Depends(rate_limit_notifications)])
async def revoke_citizen_push_device(body: RevokeDeviceBody, client_hash: str = Depends(resolve_notify_client)):
    count = notification_store.revoke_device(
        recipient_type="citizen_device",
        recipient_id=client_hash,
        device_id=body.deviceId,
    )
    return {"revokedCount": count}


@router.get("/devices/status", dependencies=[Depends(require_citizen_user)])
async def get_citizen_device_status(client_hash: str = Depends(resolve_notify_client)):
    return notification_store.get_device_status(recipient_type="citizen_device", recipient_id=client_hash)


# ----------------------------------------------------------------------
# Citizen In-App Inbox (Private to Validated Notification Client)
# ----------------------------------------------------------------------
@router.get("/inbox", dependencies=[Depends(require_citizen_user)])
async def get_citizen_inbox(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    client_hash: str = Depends(resolve_notify_client),
):
    return notification_store.list_inbox(
        recipient_type="citizen_device",
        recipient_id=client_hash,
        unread_only=unread_only,
        limit=limit,
        offset=offset,
    )


@router.get("/inbox/{notification_id}", dependencies=[Depends(require_citizen_user)])
async def get_citizen_inbox_detail(notification_id: str, client_hash: str = Depends(resolve_notify_client)):
    item = notification_store.get_inbox_item(
        recipient_type="citizen_device",
        recipient_id=client_hash,
        notification_id=notification_id,
    )
    if not item:
        raise HTTPException(status_code=404, detail="Notification not found for this client.")
    return {"notification": item}


@router.post("/inbox/read-all", dependencies=[Depends(require_citizen_user)])
async def mark_all_citizen_read(client_hash: str = Depends(resolve_notify_client)):
    count = notification_store.mark_all_read(recipient_type="citizen_device", recipient_id=client_hash)
    return {"markedRead": count}


@router.post("/inbox/{notification_id}/read", dependencies=[Depends(require_citizen_user)])
async def mark_citizen_read(notification_id: str, client_hash: str = Depends(resolve_notify_client)):
    updated = notification_store.mark_read(
        recipient_type="citizen_device",
        recipient_id=client_hash,
        notification_id=notification_id,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Notification not found for this client.")
    return {"notification": updated}


@router.post("/inbox/{notification_id}/archive", dependencies=[Depends(require_citizen_user)])
async def archive_citizen_notification(notification_id: str, client_hash: str = Depends(resolve_notify_client)):
    ok = notification_store.archive_item(
        recipient_type="citizen_device",
        recipient_id=client_hash,
        notification_id=notification_id,
    )
    if not ok:
        raise HTTPException(status_code=404, detail="Notification not found for this client.")
    return {"archived": True}


# ----------------------------------------------------------------------
# Operator Inbox & Delivery Inspection (`require_operator`)
# ----------------------------------------------------------------------
def _operator_recipient_id(workspace: Literal["all", "civic", "emergency"]) -> str:
    return "emergency_operator" if workspace == "emergency" else "civic_operator"


@router.post("/session/reset", dependencies=[Depends(rate_limit_notifications)])
async def reset_notification_session(request: Request, response: Response):
    """Clear the browser notification session cookie without touching report-tracking or anti-abuse cookies."""
    sec = cookie_security_params(request)
    response.delete_cookie(
        key=NOTIFY_COOKIE_NAME,
        path="/",
        samesite=str(sec["samesite"]),
        secure=bool(sec["secure"]),
    )
    return {"reset": True}


def _enforce_operator_workspace_role(workspace: Literal["all", "civic", "emergency"], role: str) -> None:
    if workspace == "civic" and role != "civic_operator":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Civic Operations role required.")
    if workspace == "emergency" and role != "emergency_operator":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Emergency Operations role required.")


@router.get("/operator")
async def get_operator_inbox(
    workspace: Literal["all", "civic", "emergency"] = Query(default="civic"),
    unread_only: bool = Query(default=False),
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    role: str = Depends(require_operator),
):
    _enforce_operator_workspace_role(workspace, role)
    return notification_store.list_inbox(
        recipient_type="operator",
        recipient_id=_operator_recipient_id(workspace),
        unread_only=unread_only,
        workspace_filter=workspace,
        limit=limit,
        offset=offset,
    )


@router.post("/operator/read-all")
async def mark_all_operator_read(
    workspace: Literal["all", "civic", "emergency"] = Query(default="civic"),
    role: str = Depends(require_operator),
):
    _enforce_operator_workspace_role(workspace, role)
    count = notification_store.mark_all_read(
        recipient_type="operator",
        recipient_id=_operator_recipient_id(workspace),
    )
    return {"markedRead": count, "workspace": workspace}


@router.post("/operator/{notification_id}/read")
async def mark_operator_read(
    notification_id: str,
    workspace: Literal["all", "civic", "emergency"] = Query(default="civic"),
    role: str = Depends(require_operator),
):
    _enforce_operator_workspace_role(workspace, role)
    updated = notification_store.mark_read(
        recipient_type="operator",
        recipient_id=_operator_recipient_id(workspace),
        notification_id=notification_id,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Operator notification not found.")
    return {"notification": updated}


@router.post("/operator/{notification_id}/archive")
async def archive_operator_notification(
    notification_id: str,
    workspace: Literal["all", "civic", "emergency"] = Query(default="civic"),
    role: str = Depends(require_operator),
):
    _enforce_operator_workspace_role(workspace, role)
    ok = notification_store.archive_item(
        recipient_type="operator",
        recipient_id=_operator_recipient_id(workspace),
        notification_id=notification_id,
    )
    if not ok:
        raise HTTPException(status_code=404, detail="Operator notification not found.")
    return {"archived": True}


@router.post("/operator/devices/register", dependencies=[Depends(require_operator)])
async def register_operator_push_device(body: RegisterDeviceBody):
    try:
        dev = notification_store.register_device(
            recipient_type="operator",
            recipient_id="civic_operator",
            expo_push_token=body.expoPushToken,
            platform=body.platform,
            app_id=body.appId,
            app_version=body.appVersion,
        )
        return {"device": dev, "registered": True}
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/admin/deliveries", dependencies=[Depends(require_civic_operator)])
async def inspect_notification_deliveries(limit: int = Query(default=80, ge=1, le=200)):
    return notification_store.list_delivery_audit(limit=limit)


# ----------------------------------------------------------------------
# Authenticated n8n Event Processing & Expo Push Dispatch Orchestration
# ----------------------------------------------------------------------
@router.post("/process-outbox-event", dependencies=[Depends(require_automation_service)])
async def process_outbox_event_to_notifications(body: ProcessOutboxEventBody):
    if not body.outboxEventId and not body.eventKey:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either outboxEventId or eventKey is required.",
        )
    try:
        return notification_store.process_outbox_event(
            outbox_event_id=body.outboxEventId,
            event_key=body.eventKey,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.post("/push/dispatch", dependencies=[Depends(require_automation_service)])
async def dispatch_expo_push_batch(
    limit: int = Query(default=25, ge=1, le=100),
    worker_id: str = Query(default="n8n-expo-dispatcher", min_length=1, max_length=120),
):
    return await notification_store.dispatch_push_jobs(limit=limit, worker_id=worker_id)


@router.post("/push/check-receipts", dependencies=[Depends(require_automation_service)])
async def check_expo_push_receipts(limit: int = Query(default=50, ge=1, le=100)):
    return await notification_store.check_expo_receipts(limit=limit)

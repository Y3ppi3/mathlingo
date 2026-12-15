# app/routes/payments.py
"""
Payment initialisation: an inactive placeholder.

MathLingo does not sell anything yet: there are no products, plans or prices
in the data model, and no payment provider is chosen. This endpoint fixes the
contract and the security properties a real integration must keep, without
moving money:

* the caller must be an authenticated student (cookie session + CSRF, as every
  other mutating /api endpoint);
* the request names *what* to buy, never *how much*: amount, currency,
  discount and status are not accepted (extra="forbid"), the price will be
  computed on the server from its own catalogue;
* an idempotency key is mandatory, so a retried or double-clicked request can
  never create two payments;
* it never marks anything as paid and never grants access. Only a verified
  provider webhook may do that (see docs/audit/PRODUCTION_READINESS.md).

While PAYMENTS_ENABLED is not set, the endpoint answers 503 payments_disabled.
Even when it is set, it answers 501 until a provider integration exists.
"""
import os

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.auth import get_current_user
from app.models import User
from app.services import rate_limit

router = APIRouter(prefix="/api/payments", tags=["payments"])


class PaymentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Server-side catalogue identifier of the product or plan. No catalogue
    # exists yet, so no value is valid today.
    product_code: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9_\-]+$")
    # Client-generated (e.g. UUID v4), reused verbatim on retries.
    idempotency_key: str = Field(min_length=16, max_length=128, pattern=r"^[A-Za-z0-9_\-]+$")


def payments_enabled() -> bool:
    return os.getenv("PAYMENTS_ENABLED", "").strip().lower() in {"1", "true", "yes", "on"}


@router.post("/create", status_code=status.HTTP_201_CREATED)
def create_payment(
    body: PaymentCreateRequest,
    request: Request,
    user: User = Depends(get_current_user),
):
    rate_limit.check(request, [(rate_limit.PAYMENT_PER_ACCOUNT, str(user.id))])

    if not payments_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "payments_disabled", "message": "Оплата пока недоступна"},
        )

    # Deliberately unimplemented: no product catalogue and no provider. A real
    # implementation looks the product up server-side, stores a pending
    # payment under (user.id, idempotency_key) with a unique constraint, and
    # returns the provider's confirmation URL. It must not touch access rights.
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail={"code": "payment_provider_not_configured", "message": "Платёжный провайдер не подключён"},
    )

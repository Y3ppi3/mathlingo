"""
Каталог тарифов (ВКР-07, docs/TARIFFS.md). Цена, срок и функции задаются только
здесь: клиент присылает код тарифа, но не сумму.

Цены, кроме 300 ₽ за месяц ученика, — предложение и ждут утверждения до
подключения оплаты (ВКР-08). Подписка вуза оформляется заявкой (ВКР-15), цены у
неё нет.
"""
from dataclasses import dataclass

TERMS = (1, 3, 6, 12)
PLANS = ("student", "teacher")

# Цена за месяц в рублях при сроке 1, 3, 6 и 12 месяцев: чем дольше, тем дешевле,
# а преподавательская на любом сроке ниже ученической.
MONTHLY_RUB = {
    "student": (300, 270, 255, 240),
    "teacher": (200, 180, 170, 160),
}


@dataclass(frozen=True)
class Offer:
    code: str
    plan: str
    months: int
    price_kopecks: int

    def view(self) -> dict:
        return {"code": self.code, "plan": self.plan, "months": self.months,
                "price_rub": self.price_kopecks // 100, "monthly_rub": self.price_kopecks // 100 // self.months}


OFFERS: dict[str, Offer] = {
    offer.code: offer
    for plan in PLANS
    for offer in (Offer(f"{plan}_{months}m", plan, months, monthly * months * 100)
                  for months, monthly in zip(TERMS, MONTHLY_RUB[plan]))
}


def offers(plan: str) -> list[dict]:
    return [offer.view() for offer in OFFERS.values() if offer.plan == plan]

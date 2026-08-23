"""
Единый каталог игр — один источник правды о том, какие игры существуют, к
какой категории относятся, для каких учебных уровней уместны и как
запускаются. Раньше списки игр были размазаны по трём местам фронта
(GamesHubPage, GameLauncherPage, роуты) — отсюда «хаос» с точками входа.

Уровни (User.LEVELS): school | student | advanced. Запуск описывается через
launch: kind="internal" — игра живёт на внутреннем маршруте /games/{id},
kind="subject" — тематическая игра через subject-обёртку; конкретный маршрут
собирает фронт (resolveLaunch).
"""

CATALOG: list[dict] = [
    # — Школьная программа (Ф4): внутренние маршруты /games/{id} —
    {
        "id": "balance-scales",
        "title": "Уравнение-весы",
        "description": "Уравнение — это весы. Делайте с обеими чашами одно и то же, пока слева не останется голый x.",
        "icon": "⚖️",
        "category": "Школьная программа",
        "levels": ["school"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "number-line",
        "title": "Числовая прямая",
        "description": "Ставьте дробь, десятичное или отрицательное число в нужную точку прямой. Тренирует чувство величины.",
        "icon": "📏",
        "category": "Школьная программа",
        "levels": ["school"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "speed-math",
        "title": "Скоростной счёт",
        "description": "Спринт на устный счёт: чем длиннее серия верных ответов, тем больше множитель.",
        "icon": "⚡",
        "category": "Школьная программа",
        "levels": ["school"],
        "launch": {"kind": "internal"},
    },
    # — Линейная алгебра: матричные мини-игры (внутренние маршруты /games/{id}) —
    {
        "id": "gauss_jordan",
        "title": "Побег Гаусса-Жордана",
        "description": "Превращайте матрицу в единичную преобразованиями строк — рядом собирается обратная. Чем короче, тем больше звёзд.",
        "icon": "🔐",
        "category": "Линейная алгебра",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "eigen_arrow",
        "title": "Стрелка Судьбы",
        "description": "Предскажите, куда укажет стрелка после многократного умножения на матрицу — а дальше решите, есть ли у неё судьба вообще.",
        "icon": "🧭",
        "category": "Линейная алгебра",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "breach_echelon",
        "title": "Взлом: Эшелон",
        "description": "Ограниченный буфер операций над строками и несколько целей сразу. Порядок ходов решает всё.",
        "icon": "🔓",
        "category": "Линейная алгебра",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "rank_recipe",
        "title": "Рецепт ранга",
        "description": "Собирайте зелье из ингредиентов-векторов: смесь уже имеющегося новой сути не даёт.",
        "icon": "⚗️",
        "category": "Линейная алгебра",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "basis_empire",
        "title": "Империя базисов",
        "description": "Завод из цехов-матриц. Те же цеха в другом порядке дают другой выход — на этом и строятся заказы.",
        "icon": "🏭",
        "category": "Линейная алгебра",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    # — Математический анализ: производные (внутренний маршрут /games/{id}) —
    {
        "id": "velocity_run",
        "title": "Скорость на кончиках пальцев",
        "description": "Задайте курьеру скорость на каждую секунду — и посмотрите, какой график пути из этого выйдет. Наклон графика и есть скорость.",
        "icon": "🛵",
        "category": "Математический анализ",
        "levels": ["school", "student"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "growth_garden",
        "title": "Сад скоростей роста",
        "description": "Растение разгоняется, а потом упирается в потолок. Поставьте удобрение на день, когда рост будет самым быстрым.",
        "icon": "🌱",
        "category": "Математический анализ",
        "levels": ["school", "student"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "tangent_beat",
        "title": "Тангенс на бите",
        "description": "На каждый бит — своя точка графика: назовите наклон. А иногда касательной в точке нет вовсе.",
        "icon": "🎵",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "brake_line",
        "title": "Тормози по касательной",
        "description": "Крутизна поворота задаёт предел скорости, а тормоз ограничен. Составьте план скорости так, чтобы проехать трассу быстрее всех.",
        "icon": "🏁",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "limit_reach",
        "title": "Дотянется ли",
        "description": "Сумма генератора упирается в потолок a / (1 − r). Выберите тот, что возьмёт цель за меньшее число шагов — иные не возьмут никогда.",
        "icon": "⛰️",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "infinite_deck",
        "title": "Бесконечная колода",
        "description": "Карты — члены ряда. Приведите сумму в цель, ни на одном шаге не выйдя из коридора: порядок розыгрыша решает.",
        "icon": "🎴",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "infinite_descent",
        "title": "Бесконечный спуск",
        "description": "Каждый этаж добавляет член ряда, а верёвка держит известный вес. Уйдите с самого глубокого этажа, где она ещё цела.",
        "icon": "🪢",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "wind_throw",
        "title": "Метание по ветру",
        "description": "Снос снаряда — площадь под кривой ветра за время полёта. Ветер дует в обе стороны и гасит сам себя: поймайте нужный снос.",
        "icon": "🪁",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "exposure_frame",
        "title": "Выдержка",
        "description": "Экспозиция кадра — это площадь под кривой яркости. Поймайте её в нужный диапазон, открыв затвор как можно короче.",
        "icon": "📷",
        "category": "Математический анализ",
        "levels": ["school", "student"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "rain_bracket",
        "title": "Вилка дождя",
        "description": "Замеров дождя мало, а осадки назвать надо. Постройте две суммы — заведомо меньшую и заведомо большую — и сведите их поближе.",
        "icon": "🌧️",
        "category": "Математический анализ",
        "levels": ["school", "student"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "integrator_shield",
        "title": "Щит интегратора",
        "description": "Разложите плитки заряда по минутам так, чтобы к каждому удару в накопителе хватало запаса — и потратьте как можно меньше.",
        "icon": "🛡️",
        "category": "Математический анализ",
        "levels": ["school", "student"],
        "launch": {"kind": "internal"},
    },
    {
        "id": "convergence_solitaire",
        "title": "Раскладка сходимости",
        "description": "Карты колоды — члены ряда. Открывайте по одной и скажите, сходится сумма или растёт без остановки — но не раньше, чем это можно знать.",
        "icon": "🃏",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "internal"},
    },
    # — Математический анализ: тематические игры (через /subject/{id}/game/{id}) —
    {
        "id": "deriv-fall",
        "title": "Падение производных",
        "description": "Находите производные падающих выражений, пока они не достигли дна.",
        "icon": "📉",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "subject", "subject_hint": "derivatives"},
    },
    {
        "id": "integral-builder",
        "title": "Сборка интегралов",
        "description": "Соберите правильные интегралы из предложенных частей.",
        "icon": "🧩",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "subject", "subject_hint": "integrals"},
    },
    {
        "id": "limits-approach",
        "title": "Приближение",
        "description": "Смотрите, к чему стремится график, и угадывайте предел.",
        "icon": "🔎",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "subject", "subject_hint": "limits"},
    },
    {
        "id": "series-filling",
        "title": "Наполнение",
        "description": "Следите, как растёт сумма ряда, и угадывайте, сходится ли она.",
        "icon": "🥤",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "subject", "subject_hint": "series"},
    },
    {
        "id": "slope-field",
        "title": "Наклон",
        "description": "По полю направлений угадайте, какая кривая — решение уравнения.",
        "icon": "🧭",
        "category": "Математический анализ",
        "levels": ["student", "advanced"],
        "launch": {"kind": "subject", "subject_hint": "slopefield"},
    },
]


def get_catalog() -> list[dict]:
    """Полный каталог. Фильтрацию по уровню делает фронт (одна выборка, тумблер
    «показать все» тривиален), сервер отдаёт всё с тегами levels у каждой игры."""
    return CATALOG


def entry_of(game_id: str) -> dict | None:
    """
    Полная запись каталога по id: название, иконка, категория. Нужна там, где
    игру показывают человеку целиком, а не одним названием — например, лента
    активности на дашборде берёт отсюда и иконку, и категорию как «тему».
    None на незнакомый id.
    """
    for game in CATALOG:
        if game["id"] == game_id:
            return game
    return None


def title_of(game_id: str) -> str | None:
    """
    Человеческое название игры по её id. Нужно аналитике: без него админка
    держала бы собственный словарь id -> название, а он неизбежно отстаёт —
    новая игра появляется в каталоге и тут же показывается в отчётах сырым id.
    None на незнакомый id (например, бакет «без явной игры»).
    """
    for game in CATALOG:
        if game["id"] == game_id:
            return game["title"]
    return None


def internal_ids() -> tuple[str, ...]:
    """
    id игр с внутренним маршрутом /games/{id}. Ровно они шлют телеметрию
    (game_sessions/game_events) и пишут user_game_progress — тематические
    (launch.kind == "subject") сохраняются в attempts. Отсюда аналитика берёт
    перечень игр и фронт — вкладки лидерборда: отдельный список неизбежно
    отстаёт, и события копятся, не показываясь никому.
    """
    return tuple(game["id"] for game in CATALOG if game["launch"]["kind"] == "internal")


def catalog_ids() -> tuple[str, ...]:
    """id всех игр каталога. Отсюда схемы берут допустимые game_id: иначе список
    известных игр живёт в двух местах и расходится — новая игра появляется в
    каталоге, запускается, а её прогресс и телеметрия молча отлетают по 422
    (обвязка игр глотает ошибки телеметрии, так что заметить это некому)."""
    return tuple(game["id"] for game in CATALOG)

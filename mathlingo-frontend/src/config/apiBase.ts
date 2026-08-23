// src/config/apiBase.ts
// Единый источник базового адреса бэкенда.
//
// Порядок разрешения:
//   1. Явный VITE_API_URL — если фронт и API намеренно разнесены по доменам.
//   2. Дев-режим (страница открыта с порта Vite) — тот же хост, порт 8000.
//   3. Иначе — ОТНОСИТЕЛЬНЫЕ пути: API отдаётся с того же origin, что и страница.
//
// Пункт 2 — фикс доступа по локальной сети: когда страницу открывают с телефона
// по http://192.168.x.x:5173, API становится http://192.168.x.x:8000 без правки
// конфигов под каждую машину. Раньше зашитый localhost:8000 на телефоне
// указывал на сам телефон, и запросы (а с ними и вход) молча не проходили.
//
// Пункт 3 — продакшен, где бэкенд отдаёт и собранный фронт (см. Dockerfile.prod
// и app/static_site.py). Дописывать туда :8000 нельзя: сервис слушает 443, и
// раньше именно это правило увело бы все запросы в никуда. Пустая база
// означает относительный путь `/api/...` — тот же origin, а значит кука
// SameSite=strict доходит и CORS не нужен.

/** Порты, на которых работает дев-сервер Vite (см. vite.config.ts). */
const VITE_DEV_PORTS = new Set(['5173', '5174']);

function resolveApiBase(): string {
    const explicit = import.meta.env.VITE_API_URL?.trim();
    if (explicit) return explicit.replace(/\/+$/, '');

    if (typeof window !== 'undefined' && window.location?.hostname) {
        const { protocol, hostname, port } = window.location;
        if (VITE_DEV_PORTS.has(port)) return `${protocol}//${hostname}:8000`;
        return '';
    }

    // Ни явного адреса, ни window (сборка, тесты) — привычный локальный бэкенд.
    return 'http://localhost:8000';
}

export const API_BASE = resolveApiBase();

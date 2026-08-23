// src/config/apiBase.test.ts
//
// Правило выбора адреса API легко сломать незаметно: ошибка проявится только
// на продакшене или только с телефона. Здесь закреплены все три ветки.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const realLocation = window.location;

const setLocation = (href: string) => {
    Object.defineProperty(window, 'location', {
        value: new URL(href),
        writable: true,
        configurable: true,
    });
};

const loadApiBase = async (): Promise<string> => {
    vi.resetModules();
    const mod = await import('./apiBase');
    return mod.API_BASE;
};

describe('выбор базового адреса API', () => {
    beforeEach(() => { vi.stubEnv('VITE_API_URL', ''); });

    afterEach(() => {
        vi.unstubAllEnvs();
        Object.defineProperty(window, 'location', {
            value: realLocation, writable: true, configurable: true,
        });
    });

    it('продакшен: тот же origin, относительные пути', async () => {
        // Дописать сюда :8000 значило бы увести все запросы в никуда —
        // сервис слушает 443.
        setLocation('https://mathlingo.example.com/dashboard');
        expect(await loadApiBase()).toBe('');
    });

    it('дев-сервер Vite: тот же хост, порт 8000', async () => {
        setLocation('http://localhost:5173/games');
        expect(await loadApiBase()).toBe('http://localhost:8000');
    });

    it('заход по локальной сети с телефона: адрес компьютера, не телефона', async () => {
        setLocation('http://192.168.1.159:5173/login');
        expect(await loadApiBase()).toBe('http://192.168.1.159:8000');
    });

    it('явный VITE_API_URL перебивает всё и теряет хвостовой слэш', async () => {
        vi.stubEnv('VITE_API_URL', 'https://api.example.com/');
        setLocation('https://mathlingo.example.com/');
        expect(await loadApiBase()).toBe('https://api.example.com');
    });
});

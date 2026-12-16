// Язык и аккаунт: выбор гостя в футере, перенос в аккаунт при входе,
// язык аккаунта на новом устройстве, смена аккаунта, <html lang>.
const { BASE, USERS, sleep, launch, presetStorage, login, reporter, apiFetch } = require('./lib.cjs');

(async () => {
    const browser = await launch();
    const r = reporter('locale-sync');
    const lang = (p) => p.evaluate(() => document.documentElement.lang);

    // Устройство 1: гость выбирает English в футере на /login, затем входит.
    const c1 = await browser.createBrowserContext();
    const p1 = await c1.newPage();
    await p1.setViewport({ width: 768, height: 900 });
    await presetStorage(p1, { theme: 'light' });
    await p1.goto(BASE + '/login', { waitUntil: 'networkidle0' });
    await p1.select('[data-testid="footer-language"]', 'en');
    await p1.waitForFunction(() => document.documentElement.lang === 'en');
    r.ok('LS-01 выбор в футере без перезагрузки и смены маршрута', (await p1.evaluate(() => location.pathname)) === '/login');
    await login(p1, USERS.alice);
    await sleep(800);
    const me1 = await apiFetch(p1, 'GET', '/api/me');
    r.ok('LS-02 выбор гостя записан в аккаунт при входе', me1.data?.locale === 'en', JSON.stringify(me1.data?.locale));
    r.ok('LS-03 интерфейс на английском после входа', (await lang(p1)) === 'en');

    // Устройство 2 (чистый браузер, браузерный язык — русский): язык из аккаунта.
    const c2 = await browser.createBrowserContext();
    const p2 = await c2.newPage();
    await p2.setViewport({ width: 375, height: 812 });
    await presetStorage(p2, { theme: 'dark' });
    await login(p2, USERS.alice);
    await p2.waitForFunction(() => document.documentElement.lang === 'en', { timeout: 5000 }).catch(() => {});
    r.ok('LS-04 язык аккаунта применяется на новом устройстве', (await lang(p2)) === 'en', await lang(p2));

    // Смена аккаунта на устройстве 2: у bob язык не выбран → остаётся текущий (en),
    // у carol de → применяется de.
    await apiFetch(p2, 'PUT', '/api/me/locale', { locale: 'en' });
    await p2.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' });
    await sleep(800);
    await login(p2, USERS.carol);
    await apiFetch(p2, 'PUT', '/api/me/locale', { locale: 'de' });
    await p2.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' });
    await sleep(800);
    await login(p2, USERS.alice);
    r.ok('LS-05 вход alice → en', (await lang(p2)) === 'en', await lang(p2));
    await p2.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' });
    await sleep(800);
    await login(p2, USERS.carol);
    await p2.waitForFunction(() => document.documentElement.lang === 'de', { timeout: 5000 }).catch(() => {});
    r.ok('LS-06 смена аккаунта → язык нового аккаунта (de)', (await lang(p2)) === 'de', await lang(p2));

    // Быстрые переключения в меню профиля: в аккаунте остаётся последний выбор.
    await p2.click('[data-testid="profile-menu-button"]').catch(() => {});
    for (const l of ['ru', 'zh-Hans', 'en', 'de']) {
        if (!(await p2.$(`[data-testid="usermenu-language-${l}"]`))) {
            if (!(await p2.$('[data-testid="usermenu-language"]'))) await p2.click('[data-testid="profile-menu-button"]');
            await p2.click('[data-testid="usermenu-language"]');
        }
        await p2.click(`[data-testid="usermenu-language-${l}"]`);
    }
    await sleep(1500);
    const me2 = await apiFetch(p2, 'GET', '/api/me');
    r.ok('LS-07 быстрые переключения: в аккаунте последний выбор', me2.data?.locale === 'de', JSON.stringify(me2.data?.locale));
    r.ok('LS-08 <html lang> совпадает с выбором', (await lang(p2)) === 'de');

    // Сброс языков тестовых аккаунтов.
    await apiFetch(p2, 'PUT', '/api/me/locale', { locale: null });
    await apiFetch(p1, 'PUT', '/api/me/locale', { locale: null });
    await c1.close();
    await c2.close();
    r.finish();
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });

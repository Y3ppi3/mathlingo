// Согласие на cookie в настоящем браузере: первый визит, отказ, согласие,
// отзыв из футера, отсутствие запросов к Google Fonts без согласия, работа
// входа (кука сессии и CSRF) при любом решении.
const { BASE, USERS, sleep, launch, watch, login, reporter, apiFetch } = require('./lib.cjs');

(async () => {
    const browser = await launch();
    const r = reporter('cookie-consent');
    const fresh = async () => {
        const ctx = await browser.createBrowserContext();
        const page = await ctx.newPage();
        await page.setViewport({ width: 1440, height: 900 });
        return { ctx, page, issues: watch(page) };
    };
    const visible = (page, id) => page.$(`[data-testid="${id}"]`).then(Boolean);

    // Первый визит
    let { ctx, page, issues } = await fresh();
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    r.ok('CK-01 баннер на первом визите', await visible(page, 'cookie-banner'));
    r.ok('CK-02 до решения нет запросов к Google Fonts', issues.googleFonts.length === 0, issues.googleFonts[0]);
    const order = await page.$$eval('[data-testid="cookie-banner"] button', (bs) => bs.map((b) => b.dataset.testid));
    r.ok('CK-03 три действия: принять, отклонить, настроить', ['cookie-accept', 'cookie-reject', 'cookie-settings'].every((id) => order.includes(id)), order.join(','));
    // Отказ
    await page.click('[data-testid="cookie-reject"]');
    await page.reload({ waitUntil: 'networkidle0' });
    r.ok('CK-04 после отказа баннера нет и после перезагрузки', !(await visible(page, 'cookie-banner')));
    r.ok('CK-05 после отказа шрифт не грузится', issues.googleFonts.length === 0, issues.googleFonts[0]);
    // Вход работает при отказе
    await login(page, USERS.bob);
    const put = await apiFetch(page, 'PUT', '/api/me/locale', { locale: 'ru' });
    r.ok('CK-06 вход и запрос с CSRF работают при отказе', put.status === 200, String(put.status));
    // Согласие из футера — применяется без перезагрузки
    await page.click('[data-testid="footer-cookie-settings"]');
    await page.waitForSelector('[data-testid="cookie-modal"]');
    await page.click('[data-testid="cookie-toggle-externalFonts"]');
    await page.click('[data-testid="cookie-modal-save"]');
    await sleep(1500);
    r.ok('CK-07 согласие из футера сразу подключает шрифт', issues.googleFonts.length > 0 && await page.$('#ml-external-font').then(Boolean));
    const font = await page.evaluate(() => document.fonts.check('16px Nunito'));
    r.note('CK-07a Nunito доступен браузеру', String(font));
    // Отзыв
    await page.click('[data-testid="footer-cookie-settings"]');
    await page.click('[data-testid="cookie-modal-reject"]');
    await sleep(300);
    r.ok('CK-08 отзыв убирает подключение шрифта', !(await page.$('#ml-external-font')));
    issues.googleFonts.length = 0;
    await page.reload({ waitUntil: 'networkidle0' });
    r.ok('CK-09 после отзыва и перезагрузки нет запросов к Google', issues.googleFonts.length === 0, issues.googleFonts[0]);
    const record = await page.evaluate(() => localStorage.getItem('mathlingo.cookieConsent'));
    r.ok('CK-10 запись без персональных данных', !/bob|@|alice/i.test(record) && Object.keys(JSON.parse(record)).join() === 'version,decidedAt,categories', record);
    r.ok('CK-11 сессия не пострадала', await page.evaluate(() => fetch('/api/me', { credentials: 'include' }).then((x) => x.status)) === 200);
    r.ok('CK-12 CSP без нарушений', issues.csp.length === 0, issues.csp.slice(0, 2).join(' | '));
    await ctx.close();

    // Согласие сразу → после перезагрузки шрифт подключает consent-init.js
    ({ ctx, page, issues } = await fresh());
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await page.click('[data-testid="cookie-accept"]');
    issues.googleFonts.length = 0;
    await page.reload({ waitUntil: 'networkidle0' });
    r.ok('CK-13 «Принять все» сохраняется, шрифт грузится при следующем визите', issues.googleFonts.length > 0 && !(await visible(page, 'cookie-banner')));
    r.ok('CK-14 CSP без нарушений при загруженном шрифте', issues.csp.length === 0, issues.csp.slice(0, 2).join(' | '));
    // Клавиатура: Esc закрывает окно, фокус возвращается
    await page.focus('[data-testid="footer-cookie-settings"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-testid="cookie-modal"]');
    await page.keyboard.press('Escape');
    await sleep(200);
    const focused = await page.evaluate(() => document.activeElement?.dataset?.testid);
    r.ok('CK-15 окно открывается с клавиатуры, Esc закрывает, фокус возвращается', !(await visible(page, 'cookie-modal')) && focused === 'footer-cookie-settings', focused);
    await ctx.close();

    r.finish();
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });

// Каталог тем (ВКР-01, docs/CATALOG.md): админка «Темы и покрытие» и список тем
// на дашборде. 375×740 и 1280×900, обе темы. Стенд: E2E_PILOT=1 python local_stand.py
const { BASE, OUT, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');
const path = require('path');

const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const r = reporter('catalog-flow');
const TAIL = 'Определённый интеграл';
const ROOT = 'Первообразная степенной функции';

async function newPage(browser, { width, height, theme }) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme });
    page.issues = watch(page);
    return page;
}

const has = (page, value) => page.waitForFunction((v) => document.body.innerText.includes(v), { timeout: 10000 }, value);
const row = (name) => `tr[data-topic="${name}"]`;
const rowText = (page, name) => page.$eval(row(name), (el) => el.innerText);
const waitRow = (page, name, value) => page.waitForFunction(
    (s, v) => document.querySelector(s)?.innerText.includes(v), { timeout: 10000 }, row(name), value);

async function clickIn(page, selector, label) {
    const found = await page.evaluate((selector, label) => {
        const button = [...document.querySelectorAll(`${selector} button`)].find((b) => b.textContent.trim() === label);
        if (button) button.click();
        return Boolean(button);
    }, selector, label);
    if (!found) throw new Error(`нет кнопки «${label}» в ${selector}`);
}

async function shot(page, label) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    r.ok(`${label}: без горизонтальной прокрутки`, overflow <= 1, String(overflow));
    await page.screenshot({ path: path.join(OUT, `cat-${label}.png`), fullPage: true });
}

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    try {
        for (const view of [{ width: 375, height: 740, theme: 'light' }, { width: 1280, height: 900, theme: 'dark' }]) {
            const at = `${view.width}`;
            const admin = await newPage(browser, view);
            await admin.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
            await admin.waitForSelector('input[type="password"]');
            await (await admin.$('input')).type(ADMIN.email);
            await admin.type('input[type="password"]', ADMIN.password);
            await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
            await admin.goto(BASE + '/admin/topics', { waitUntil: 'networkidle0' });
            await has(admin, 'Доступно в планах: 8 из 8');
            r.ok(`${at}: все темы наборов доступны в планах`, true);
            r.ok(`${at}: у темы видны предпосылки`, (await rowText(admin, TAIL)).includes(`После: ${ROOT}`));
            await shot(admin, `${at}-topics`);

            await clickIn(admin, row(ROOT), 'Снять');
            await has(admin, `Сначала снимите темы, которые на неё опираются: ${TAIL}`);
            r.ok(`${at}: тему с зависимыми снять нельзя`, true);

            await clickIn(admin, row(TAIL), 'Снять');
            await waitRow(admin, TAIL, 'Черновик');
            await has(admin, 'Доступно в планах: 7 из 8');

            // Без подтверждения длительностей тему не опубликовать.
            await clickIn(admin, row(TAIL), 'Настроить');
            await admin.waitForSelector('input[name="durations"]');
            await shot(admin, `${at}-dialog`);
            await admin.click('input[name="durations"]');
            await clickIn(admin, '[role="dialog"]', 'Сохранить');
            await waitRow(admin, TAIL, 'длительности не подтверждены редактором');
            r.ok(`${at}: теме без подтверждённых длительностей публикация закрыта`, await admin.$eval(row(TAIL),
                (el) => [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Опубликовать').disabled));
            await clickIn(admin, row(TAIL), 'Настроить');
            await admin.waitForSelector('input[name="durations"]');
            await admin.click('input[name="durations"]');
            await clickIn(admin, '[role="dialog"]', 'Сохранить');
            await waitRow(admin, TAIL, '—');
            await clickIn(admin, row(TAIL), 'Опубликовать');
            await has(admin, 'Доступно в планах: 8 из 8');
            r.ok(`${at}: после подтверждения тема снова в планах`, true);
            r.ok(`${at}: админка без ошибок страницы и CSP`, !admin.issues.errors.length && !admin.issues.csp.length,
                JSON.stringify(admin.issues));

            // Ученик: на дашборде по одной теме из раздела, остальные по кнопке.
            const student = await newPage(browser, view);
            await student.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
            const name = `cat_${Date.now().toString(36)}_${view.width}`;
            const made = await apiFetch(student, 'POST', '/api/register/',
                { username: name, email: `${name}@example.com`, password: 'Learner-pass-123' });
            if (made.status >= 300) throw new Error(JSON.stringify(made));
            await apiFetch(student, 'POST', '/api/login/', { email: `${name}@example.com`, password: 'Learner-pass-123' });
            const on = await admin.evaluate(async () => (await fetch('/admin/feature-flags/adaptive_learning', {
                method: 'PUT', credentials: 'include',
                headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': (await fetch('/admin/me', { credentials: 'include' })).headers.get('X-CSRF-Token') || '' },
                body: JSON.stringify({ enabled: true, rules: {} }),
            })).status);
            r.ok(`${at}: флаг пилота включён`, on === 200, String(on));
            await student.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' });
            await student.waitForSelector('[data-testid="pilot-card"]');
            const cards = () => student.$$eval('[data-testid="pilot-card"] [data-skill]', (els) => els.map((e) => e.dataset.skill));
            r.ok(`${at}: свёрнуто — по одной теме из раздела`,
                (await cards()).join() === 'one_sided_limits,power_rule,antiderivative_power,partial_sums', (await cards()).join());
            await student.click('[data-testid="pilot-show-all"]');
            r.ok(`${at}: по кнопке видны все восемь`, (await cards()).length === 8, (await cards()).join());
            await student.click('[data-skill="definite_integral"] summary');
            const about = await student.$eval('[data-skill="definite_integral"]', (el) => el.innerText);
            r.ok(`${at}: у темы названа предпосылка и критерий`,
                about.includes(ROOT) && about.includes('все задания повторной проверки верны с первого ответа'), about);
            await settle(student);
            await shot(student, `${at}-dashboard`);
            r.ok(`${at}: ученик без ошибок страницы и CSP`, !student.issues.errors.length && !student.issues.csp.length,
                JSON.stringify(student.issues));
        }
    } catch (e) {
        r.ok('сценарий дошёл до конца', false, String(e.stack || e));
    } finally {
        await browser.close();
        r.finish();
    }
})();

// Помощник Чубзик в тренажёре на настоящем бэкенде: уровни 1–4, ни ответ,
// ни разбор не приходят в ответе /hint и не попадают в текст подсказок;
// смена языка переводит открытые подсказки без новых запросов; новое задание
// сбрасывает подсказки; проактивное предложение после двух ошибок.
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, reporter, apiFetch } = require('./lib.cjs');

// Число из записи ответа/параметра: 0,25 · 0.25 · 1/4 · 25% → 0.25 (как
// exam_hints.reveals_answer на сервере). null — не число.
function toNumber(v) {
    const t = String(v).trim().replace(',', '.').replace(/\s/g, '');
    let m;
    if ((m = /^(-?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(t))) return Number(m[1]) / Number(m[2]);
    if ((m = /^(-?\d+(?:\.\d+)?)%$/.exec(t))) return Number(m[1]) / 100;
    return /^-?\d+(?:\.\d+)?$/.test(t) ? Number(t) : null;
}
const same = (a, b) => a !== null && b !== null && Math.abs(a - b) < 1e-9;

(async () => {
    const browser = await launch();
    const r = reporter('assistant');
    for (const width of [375, 1440]) {
        const ctx = await browser.createBrowserContext();
        const page = await ctx.newPage();
        await page.setViewport({ width, height: width < 500 ? 812 : 900 });
        const issues = watch(page);
        await presetStorage(page, { locale: 'ru', theme: 'light' });
        const hintBodies = [];
        const hintParams = [];
        page.on('response', async (res) => {
            if (/\/api\/exam\/tasks\/\d+\/hint$/.test(new URL(res.url()).pathname)) {
                const text = await res.text().catch(() => '');
                hintBodies.push(text);
                try { hintParams.push(...Object.values(JSON.parse(text).params || {})); } catch { /* не JSON */ }
            }
        });
        await login(page, USERS.carol);
        // Язык аккаунта мог остаться от прошлого прогона — начинаем с русского.
        await apiFetch(page, 'PUT', '/api/me/locale', { locale: 'ru' });
        await page.goto(BASE + '/exam/train', { waitUntil: 'networkidle0' });
        await page.waitForSelector('[data-testid="assistant-ask"]');
        const W = `${width}px`;
        // Видимый текст подсказок (без скрытой подписи «Подсказка N из 4»).
        const hints = () => page.$$eval('[data-testid="assistant-hint"]', (els) => els.map((e) => {
            const c = e.cloneNode(true); c.querySelectorAll('.sr-only').forEach((x) => x.remove()); return c.textContent.trim();
        }));


        for (let level = 1; level <= 4; level++) {
            await page.click('[data-testid="assistant-ask"]');
            await page.waitForFunction((n) => document.querySelectorAll('[data-testid="assistant-hint"]').length === n, {}, level);
        }
        r.ok(`AS-01 ${W} четыре уровня по порядку`, (await hints()).length === 4);
        r.ok(`AS-02 ${W} пятой подсказки нет`, !(await page.$('[data-testid="assistant-ask"]')));
        const ru = await hints();

        // Смена языка из меню профиля: подсказки остаются и переводятся.
        const before = hintBodies.length;
        const typed = '12345';
        await page.type('[data-testid="exam-answer"]', typed);
        await page.click('[data-testid="profile-menu-button"]');
        await page.click('[data-testid="usermenu-language"]');
        await page.click('[data-testid="usermenu-language-de"]');
        await page.waitForFunction(() => document.documentElement.lang === 'de');
        // Закрыть меню профиля, чтобы оно не перекрывало упражнение.
        if (await page.$('[data-testid="usermenu-language"]')) await page.click('[data-testid="profile-menu-button"]');
        await sleep(400);
        const de = await hints();
        r.ok(`AS-03 ${W} смена языка переводит открытые подсказки`, de.length === 4 && de.every((t, i) => t !== ru[i]), de[0]);
        r.ok(`AS-04 ${W} без новых запросов подсказок`, hintBodies.length === before);
        r.ok(`AS-05 ${W} маршрут и введённый ответ сохранились`,
            (await page.evaluate(() => location.pathname)) === '/exam/train' && (await page.$eval('[data-testid="exam-answer"]', (e) => e.value)) === typed);
        await page.screenshot({ path: path.join(OUT, `assistant_${width}_de.png`), fullPage: true });

        // Неверный ответ → сервер показывает правильный; сверяем, что подсказки его не содержали.
        await page.click('[data-testid="exam-check"]');
        await page.waitForSelector('[data-testid="exam-next"]', { timeout: 10000 }).catch(async (e) => {
            await page.screenshot({ path: path.join(OUT, `assistant_${width}_FAIL.png`), fullPage: true });
            throw e;
        });
        const shown = await page.evaluate(() => document.querySelector('main')?.innerText ?? '');
        const answer = (await page.evaluate(() => window.__lastAnswer)) ?? null;
        const correct = /(?:ist|answer is|答案是|ответ:)\s*([^\s—]+)/i.exec(shown)?.[1]?.replace(/[.。]$/, '');
        r.note(`AS-06 ${W} правильный ответ задания`, String(correct ?? answer));
        if (correct) {
            const ans = toNumber(correct);
            const leaked = hintParams.filter((v) => (ans !== null ? same(toNumber(v), ans) : String(v) === correct));
            r.ok(`AS-07 ${W} ни один параметр /hint не равен ответу (с учётом 0,5 = 1/2 = 50%)`, leaked.length === 0, JSON.stringify(leaked));
            const esc = correct.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const token = new RegExp(`(^|[^0-9.,/])${esc}($|[^0-9.,/])`);
            if (correct.replace(/\D/g, '').length >= 2) {
                r.ok(`AS-08 ${W} ответ не встречается в видимом тексте подсказок`, [...ru, ...de].every((t) => !token.test(t)), [...ru, ...de].find((t) => token.test(t)));
            } else {
                // Однозначный ответ совпадает с цифрами из постоянных формулировок — только данные.
                r.note(`AS-08 ${W} ответ однозначный (${correct}) — текст не сверяется`, [...ru, ...de].filter((t) => token.test(t)).length + ' совпадений с цифрой');
            }
        }
        r.ok(`AS-09 ${W} в ответах /hint нет разбора и ответа как полей`, hintBodies.every((b) => !/"(answer|correct_answer|solution)"/.test(b)));

        // Повтор того же задания → ещё одна ошибка → предложение подсказки не показывается (подсказки исчерпаны);
        // следующее задание → подсказки сброшены.
        await page.click('[data-testid="exam-next"]');
        await page.waitForSelector('[data-testid="assistant-ask"]');
        r.ok(`AS-10 ${W} новое задание сбрасывает подсказки`, (await hints()).length === 0);
        for (let i = 0; i < 2; i++) {
            await page.type('[data-testid="exam-answer"]', '-99999');
            await page.click('[data-testid="exam-check"]');
            await page.waitForSelector('[data-testid="exam-retry"], [data-testid="exam-next"]');
            if (i === 0) { await page.click('[data-testid="exam-retry"]'); await sleep(200); }
        }
        r.ok(`AS-11 ${W} после двух ошибок Чубзик предлагает подсказку`, !!(await page.$('[data-testid="assistant-offer-yes"]')));
        await page.click('[data-testid="assistant-offer-yes"]');
        await page.waitForSelector('[data-testid="assistant-hint"]');
        r.ok(`AS-12 ${W} «да» открывает первую подсказку`, (await hints()).length === 1);
        const box = await page.$eval('[data-testid="assistant"]', (e) => { const b = e.getBoundingClientRect(); return { w: b.width, vw: innerWidth }; });
        r.ok(`AS-13 ${W} панель помещается по ширине`, box.w <= box.vw, JSON.stringify(box));
        await page.screenshot({ path: path.join(OUT, `assistant_${width}_offer.png`), fullPage: true });
        r.ok(`AS-14 ${W} CSP и ошибки JS`, issues.csp.length === 0 && issues.errors.length === 0, [...issues.csp, ...issues.errors].slice(0, 2).join(' | '));
        // Сбросить язык аккаунта для следующих прогонов.
        await page.evaluate(async () => {
            const m = await fetch('/api/me', { credentials: 'include' });
            await fetch('/api/me/locale', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': m.headers.get('X-CSRF-Token') || '' }, body: JSON.stringify({ locale: null }) });
        });
        await ctx.close();
    }
    r.finish();
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });

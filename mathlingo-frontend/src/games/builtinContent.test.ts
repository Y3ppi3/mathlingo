// src/games/builtinContent.test.ts
//
// Математическая проверка встроенного контента сценарных игр
// (mathlingo-backend/app/services/builtin_game_content.json). Каждая задача
// проверяется ЧИСЛЕННО тем же mathjs, что считает в игре:
//   * производные — центральной разностью: верный вариант совпадает с
//     производной, ни один другой не совпадает (иначе эквивалентный ответ
//     засчитывался бы ошибкой — так было в d3/d8/d10 до исправления);
//   * интегралы — производная собранного ответа равна подынтегральной
//     функции, и ни одна «ловушка» не равна (с точностью до знака) детали
//     правильного ответа (так было в i2, i4);
//   * пределы — значения по обе стороны от точки подходят к ответу, ни к
//     какому другому варианту; «не существует» — стороны расходятся;
//   * ряды — частичные суммы подходят к ответу; «расходится» — нет;
//   * поле направлений — ровно один вариант проходит через точку старта и
//     удовлетворяет уравнению.
// Нотация вариантов ограничена тем, что умеет переводчик ниже: новая запись
// в контенте, которую он не понимает, роняет тест — это сознательно.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { math } from '../utils/mathEngine';

const content = JSON.parse(readFileSync(
    process.env.BUILTIN_CONTENT_PATH
        ?? resolve(__dirname, '../../../mathlingo-backend/app/services/builtin_game_content.json'), 'utf8',
));

type Fn = (x: number) => number;

const compileX = (expr: string): Fn => {
    const code = math.compile(expr);
    return (x: number) => Number(code.evaluate({ x }));
};

/** LaTeX-подмножество DerivFall → выражение mathjs. */
export const latexToMath = (tex: string): string => {
    let s = tex;
    s = s.replace(/\\left|\\right/g, '');
    // \dfrac{a}{b} (вложенность без фигурных внутри a/b, кроме \sqrt{…}).
    for (let i = 0; i < 4; i++) {
        s = s.replace(/\\dfrac\{((?:[^{}]|\{[^{}]*\})*)\}\{((?:[^{}]|\{[^{}]*\})*)\}/g, '(($1)/($2))');
    }
    s = s.replace(/\\sqrt\{([^{}]*)\}/g, 'sqrt($1)');
    s = s.replace(/\\cdot/g, '*');
    // \sin^2 x → (sin(x))^2 ; \sin x → sin(x)
    s = s.replace(/\\(sin|cos|tan|ln)\^(\d) ?x/g, (_, f, p) => `(${f === 'ln' ? 'log' : f}(x))^${p}`);
    s = s.replace(/\\(sin|cos|tan|ln) ?x/g, (_, f) => `${f === 'ln' ? 'log' : f}(x)`);
    s = s.replace(/\\ln/g, 'log');
    s = s.replace(/\^\{([^{}]*)\}/g, '^($1)');
    s = s.replace(/e\^/g, 'exp(1)^');
    if (/\\/.test(s)) throw new Error(`непереведённый LaTeX: ${tex} → ${s}`);
    return implicitMul(s);
};

/** Юникод-запись IntegralBuilder → выражение mathjs. */
const SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁻': '-', '⁺': '+', 'ˣ': 'x' };
export const unicodeToMath = (u: string): string => {
    let s = u.trim();
    s = s.replace(/ln\|x\|/g, 'log(abs(x))');
    s = s.replace(/([⁰¹²³⁴⁻⁺ˣ]+)/g, (m) => `^(${[...m].map((c) => SUP[c]).join('')})`);
    s = s.replace(/(sin|cos|tan) (\d*x\^\(\d\)|\d*x)/g, '$1($2)');
    s = s.replace(/·/g, '*');
    s = s.replace(/e\^/g, 'exp(1)^');
    // «1/2x²» в учебной записи — это 1/(2x²).
    s = s.replace(/^1\/2x\^\(2\)$/, '1/(2x^(2))');
    if (/[^\w\s()+\-*/^.|]/.test(s)) throw new Error(`непереведённая запись: ${u} → ${s}`);
    return implicitMul(s);
};

const SAMPLE_X = [0.37, 0.81, 1.23, 1.71, 2.29];
const close = (a: number, b: number, tol = 1e-5) => {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
    return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
};
// Неявное умножение перед функцией: «x cos(x)», «2x exp(…)» → «x*cos(x)».
const implicitMul = (s: string) => s.replace(/([0-9x)])\s*(sin|cos|tan|log|exp|sqrt|abs)\(/g, '$1*$2(');
const sameFn = (f: Fn, g: Fn) => SAMPLE_X.every((x) => close(f(x), g(x)));
const deriv = (f: Fn): Fn => (x) => (f(x + 1e-5) - f(x - 1e-5)) / 2e-5;

describe('встроенный контент: ответ буквально среди вариантов', () => {
    // Игры сравнивают строки: численно верный вариант, записанный иначе, чем
    // ответ, снова дал бы «неверно» за правильный выбор (как было с d3).
    it.each(['derivfall', 'mathlab:limits', 'mathlab:series', 'mathlab:slopefield'])('%s', (key) => {
        const items = content[key].problems ?? content[key].tasks;
        for (const item of items) expect(item.options, item.id).toContain(item.answer ?? item.correct_answer);
    });
});

describe('встроенный контент: «Падение производных»', () => {
    for (const p of content.derivfall.problems) {
        it(`${p.id}: верный вариант — единственный, равный производной`, () => {
            const fnTex = p.problem.replace(/\\left|\\right/g, '').replace(/^\s*\(/, '').replace(/\)'\s*=\s*\?\s*$/, '');
            const f = compileX(latexToMath(fnTex));
            const df = deriv(f);
            const matching = p.options.filter((o: string) => sameFn(compileX(latexToMath(o)), df));
            expect(matching, `совпадают с производной: ${matching.join(' | ')}`).toEqual([p.answer]);
            expect(new Set(p.options).size).toBe(p.options.length);
        });
    }
});

describe('встроенный контент: «Сборка интегралов»', () => {
    for (const p of content.integralbuilder.problems) {
        it(`${p.id}: ответ — первообразная, ловушки не дублируют детали`, () => {
            const integrand = compileX(unicodeToMath(p.question.replace(/^∫\s*/, '').replace(/\s*dx$/, '')));
            const body = p.solution_pieces.filter((x: string) => x !== '+C').join(' ').replace(/^- /, '-');
            const F = compileX(unicodeToMath(body.replace(/- (?=\S)/g, '-')));
            for (const x of SAMPLE_X) expect(close(deriv(F)(x), integrand(x), 1e-4)).toBe(true);
            const pieces = p.solution_pieces.filter((x: string) => x !== '+C' && x !== '-').map((x: string) => compileX(unicodeToMath(x)));
            // Отдельная деталь «-» в ответе: тогда и «минус-ловушка» могла бы
            // собраться в верный ответ — проверяем равенство с точностью до знака.
            const hasMinusPiece = p.solution_pieces.includes('-');
            for (const d of p.distractors) {
                const g = compileX(unicodeToMath(d));
                for (const piece of pieces) {
                    expect(sameFn(g, piece), `ловушка «${d}» равна детали ответа`).toBe(false);
                    if (hasMinusPiece) expect(sameFn(g, (x) => -piece(x)), `ловушка «${d}» равна детали со знаком минус`).toBe(false);
                }
            }
        });
    }
});

/** Значение варианта ответа: число, константа или null для «словесных». */
export const optionValue = (o: string): number | null => {
    const s = o.replace(/−/g, '-').replace(/π/g, 'pi').replace(/²/g, '^2').replace(/^ln /, 'log').trim();
    if (s === '∞') return Infinity;
    if (/^[a-zа-яё ]+$/i.test(s) && s !== 'e' && s !== 'pi') return null;
    const v = Number(math.evaluate(s.replace(/^log(\d)/, 'log($1)')));
    return Number.isFinite(v) ? v : null;
};

describe('встроенный контент: «Приближение» (пределы)', () => {
    for (const t of content['mathlab:limits'].tasks) {
        it(`${t.id}: значения у точки ${t.approach_x} подходят к ответу «${t.correct_answer}»`, () => {
            const f = compileX(t.function_expression);
            const sides: number[] = t.approach_x === 'infinity' ? [f(1e6)] : t.approach_x === '-infinity' ? [f(-1e6)]
                : [f(Number(t.approach_x) - 1e-4), f(Number(t.approach_x) + 1e-4)];
            const exists = sides.length === 1 || close(sides[0], sides[1], 1e-2);
            const target = optionValue(t.correct_answer);
            if (t.correct_answer === 'не существует') {
                expect(exists, `стороны: ${sides}`).toBe(false);
            } else {
                expect(exists).toBe(true);
                expect(target).not.toBeNull();
                for (const v of sides) expect(close(v, target!, 1e-2), `f≈${v}, ответ ${target}`).toBe(true);
                for (const o of t.options) {
                    if (o === t.correct_answer) continue;
                    const ov = optionValue(o);
                    if (ov !== null) expect(close(ov, target!, 1e-2), `вариант «${o}» тоже подходит`).toBe(false);
                }
            }
        });
    }
});

describe('встроенный контент: «Наполнение» (ряды)', () => {
    const partial = (expr: string, n: number) => {
        const a = math.compile(expr);
        let s = 0;
        for (let k = 1; k <= n; k++) s += Number(a.evaluate({ n: k }));
        return s;
    };
    for (const t of content['mathlab:series'].tasks) {
        it(`${t.id}: Σ ${t.function_expression} → «${t.correct_answer}»`, () => {
            const s1 = partial(t.function_expression, 100000);
            const s2 = partial(t.function_expression, 100001);
            if (t.correct_answer === 'расходится') {
                // Либо частичные суммы растут без границ, либо скачут.
                expect(Math.abs(s1) > 10 || Math.abs(s2 - s1) > 0.5, `S=${s1}, ${s2}`).toBe(true);
            } else {
                const target = optionValue(t.correct_answer)!;
                expect(close(s1, target, 1e-4), `S=${s1}, ответ ${target}`).toBe(true);
                for (const o of t.options) {
                    if (o === t.correct_answer) continue;
                    const ov = optionValue(o);
                    if (ov !== null) expect(close(ov, target, 1e-3)).toBe(false);
                }
            }
        });
    }
});

describe('встроенный контент: «Наклон» (поле направлений)', () => {
    for (const t of content['mathlab:slopefield'].tasks) {
        it(`${t.id}: ровно «${t.correct_answer}» решает dy/dx = ${t.function_expression}`, () => {
            const field = math.compile(t.function_expression);
            const [x0, y0] = t.start_point as [number, number];
            const solves = (o: string) => {
                const y = compileX(o);
                if (!close(y(x0), y0, 1e-9)) return false;
                const xs = [-1.5, -0.8, -0.3, 0.4, 0.9, 1.4].map((d) => x0 + d);
                return xs.every((x) => {
                    const yx = y(x);
                    if (!Number.isFinite(yx)) return true; // вне области определения
                    return close(deriv(y)(x), Number(field.evaluate({ x, y: yx })), 1e-4);
                });
            };
            expect(t.options.filter(solves)).toEqual([t.correct_answer]);
        });
    }
});

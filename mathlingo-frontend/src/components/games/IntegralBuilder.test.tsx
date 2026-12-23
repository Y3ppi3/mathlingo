// «Сборка интегралов». Фрагменты — настоящие кнопки: Tab доводит до них фокус,
// Enter и Пробел выбирают (у нативной <button> это делает браузер). После
// перемещения фрагмента фокус не теряется. Неверная сборка остаётся на месте
// и получает конкретную подсказку: для ∫ x² dx — «производная x³ равна 3x²».
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IntegralBuilder from './IntegralBuilder';
import { derivativeText, integralHint } from '../../games/integralBuilder/hint';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface RawProblem { id: string; question: string; solution_pieces: string[]; distractors: string[]; difficulty: 'easy' | 'medium' | 'hard' }
// Тот же источник, что у builtinContent.test.ts (и та же переменная для CI).
const content = JSON.parse(readFileSync(
    process.env.BUILTIN_CONTENT_PATH
        ?? resolve(__dirname, '../../../../mathlingo-backend/app/services/builtin_game_content.json'), 'utf8',
));
const BUILTIN: RawProblem[] = content.integralbuilder.problems;

const X2 = { id: 'i1', question: '∫ x² dx', solutionPieces: ['x³/3', '+C'], distractors: ['x²/2', '3x²', 'x³', '2x'], difficulty: 'easy' as const };

let container: HTMLDivElement;
let root: Root;
const piece = (text: string, where: 'add' | 'remove') =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${where === 'add' ? 'Добавить' : 'Убрать'} «${text}» ${where === 'add' ? 'в решение' : 'из решения'}"]`);
const btn = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
const press = (el: HTMLElement | null) => { expect(el).toBeTruthy(); act(() => { el!.focus(); el!.click(); }); };
const solutionTexts = () => [...container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Убрать"]')].map((b) => b.textContent);

beforeEach(() => {
    let tick = 0;   // детерминированная последовательность: id различны, перемешивание повторяемо
    vi.spyOn(Math, 'random').mockImplementation(() => ((tick++ * 37) % 101) / 101);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<IntegralBuilder problemsSource={[X2]} initialDifficulty={1} />));
    act(() => btn('Начать игру')!.click());
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

describe('«Сборка интегралов»: клавиатура', () => {
    it('фрагменты — нативные кнопки в порядке Tab, с понятной подписью', () => {
        const pieces = [...container.querySelectorAll<HTMLElement>('[data-piece-id]')];
        expect(pieces).toHaveLength(6);
        for (const p of pieces) {
            expect(p.tagName).toBe('BUTTON');
            expect(p.getAttribute('type')).toBe('button');
            expect(p.tabIndex).toBe(0);
        }
        expect(piece('x³', 'add')).toBeTruthy();
    });

    it('после добавления фокус — на соседнем фрагменте, после последнего — на «Проверить»', () => {
        const order = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Добавить"]')].map((b) => b.textContent!);
        press(piece(order[0], 'add'));
        expect(document.activeElement?.textContent).toBe(order[1]);    // встал на место ушедшего
        for (const text of order.slice(1)) press(piece(text, 'add'));
        expect(document.activeElement).toBe(btn('Проверить'));
    });

    it('после удаления фокус — на соседнем фрагменте решения, а у пустого решения — на вернувшемся', () => {
        press(piece('x³', 'add'));
        press(piece('+C', 'add'));
        press(piece('x³', 'remove'));
        expect(document.activeElement?.getAttribute('aria-label')).toBe('Убрать «+C» из решения');
        press(piece('+C', 'remove'));
        expect(document.activeElement?.getAttribute('aria-label')).toBe('Добавить «+C» в решение');
    });
});

describe('«Сборка интегралов»: ошибка, подсказка, повтор', () => {
    it('x³ вместо x³/3: подсказка про производную, собранное остаётся; затем верный ответ', () => {
        press(piece('x³', 'add'));
        press(piece('+C', 'add'));
        act(() => btn('Проверить')!.click());
        const feedback = container.querySelector<HTMLElement>('[data-testid="ib-feedback"]')!;
        expect(feedback.dataset.tone).toBe('error');
        expect(feedback.textContent).toContain('производная x³ равна 3x², а под интегралом x²');
        expect(solutionTexts()).toEqual(['x³', '+C']);                  // ничего не сброшено
        expect(container.textContent).toMatch(/Счёт:\s*0/);

        press(piece('x³', 'remove'));
        press(piece('x³/3', 'add'));
        act(() => btn('Проверить')!.click());
        expect(feedback.dataset.tone).toBe('ok');
        expect(container.textContent).toMatch(/Счёт:\s*10/);
    });

    it('без +C — подсказка про постоянную', () => {
        press(piece('x³/3', 'add'));
        act(() => btn('Проверить')!.click());
        expect(container.querySelector('[data-testid="ib-feedback"]')?.textContent).toContain('не хватает постоянной +C');
    });
});

describe('подсказки ко встроенным задачам', () => {
    it.each(BUILTIN.flatMap((p) => p.distractors.map((d) => [p.question, d, p] as const)))(
        '%s, лишний «%s»: подсказка с производной, без десятичных дробей',
        (_q, distractor, p) => {
            const problem = { question: p.question, solutionPieces: p.solution_pieces };
            const hint = integralHint(problem, [{ text: distractor, isCorrect: false }, { text: '+C', isCorrect: true }]);
            expect(hint).toContain(`производная ${distractor} равна`);
            expect(hint).not.toMatch(/\d\.\d|\^\(|undefined|NaN/);
        },
    );

    it('знак: для ∫ sin 2x dx без «-» — производная cos 2x/2 равна -sin 2x', () => {
        expect(derivativeText('cos 2x/2')).toBe('-sin 2x');
        expect(derivativeText('tan x')).toBe('1/cos² x');
        const hint = integralHint(
            { question: '∫ sin 2x dx', solutionPieces: ['-', 'cos 2x/2', '+C'] },
            [{ text: 'cos 2x/2', isCorrect: true }, { text: '+C', isCorrect: true }],
        );
        expect(hint).toContain('Не хватает «-»');
    });
});

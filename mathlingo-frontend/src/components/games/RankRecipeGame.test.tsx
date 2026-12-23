// «Рецепт ранга»: пробный раунд перед обычным уровнем. В котле (1, 0), выбор
// между (2, 0) и (0, 1); объяснение сразу, повтор после ошибки, переход к
// обычному уровню, пропуск и повторный запуск через «Как играть». Пробный
// раунд не трогает звёзды, прогресс и телеметрию (onPick/onComplete).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RankRecipeGame from './RankRecipeGame';
import { resetRankRecipeSessionForTests } from '../../games/rankRecipe/session';
import { RANK_RECIPE_LEVELS } from '../../games/rankRecipe/levels';
import { createTrial, pickTrial, TRIAL_NEW, TRIAL_SAME } from '../../games/rankRecipe/trial';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const level = RANK_RECIPE_LEVELS[0];
const q = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };

function renderGame(props: Partial<Parameters<typeof RankRecipeGame>[0]> = {}) {
    const handlers = { onPick: vi.fn(), onComplete: vi.fn(), onRestart: vi.fn(), onExit: vi.fn() };
    act(() => root.render(<RankRecipeGame level={level} {...handlers} {...props} />));
    return handlers;
}

beforeEach(() => {
    resetRankRecipeSessionForTests();
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

describe('пробный раунд: движок', () => {
    it('старт: в котле (1, 0), ранг 1 из 2', () => {
        const t = createTrial();
        expect(t.cauldron.added.map((i) => i.vector)).toEqual([[1, 0]]);
        expect(t.cauldron.rank).toBe(1);
        expect(t.solved).toBe(false);
    });

    it('(2, 0) — тот же вкус: ранг остаётся 1, котёл прежний, можно снова', () => {
        const t = pickTrial(createTrial(), TRIAL_SAME);
        expect(t.solved).toBe(false);
        expect(t.cauldron.rank).toBe(1);
        expect(t.cauldron.added).toHaveLength(1);
        expect(t.answer?.correct).toBe(false);
        expect(t.answer?.explanation).toContain('(2, 0) = 2 × Кора');
        expect(t.answer?.explanation).toContain('усиливает существующий вкус');
        expect(t.answer?.explanation).toContain('ранг остаётся 1');
        expect(pickTrial(t, TRIAL_SAME).answer?.correct).toBe(false);      // повтор той же ошибки — то же объяснение
    });

    it('(0, 1) — новое направление: ранг растёт с 1 до 2', () => {
        const t = pickTrial(pickTrial(createTrial(), TRIAL_SAME), TRIAL_NEW);
        expect(t.solved).toBe(true);
        expect(t.cauldron.rank).toBe(2);
        expect(t.answer?.explanation).toContain('добавляет новое направление');
        expect(t.answer?.explanation).toContain('повышает ранг с 1 до 2');
    });
});

describe('пробный раунд в игре', () => {
    it('первый заход: правила → пример → ошибка и повтор → успех → обычный уровень', () => {
        const h = renderGame();
        click(btn('Понятно, к примеру'));
        expect(q('rank-trial')).toBeTruthy();
        // Координаты — прямо в примере.
        expect(q('rank-trial-cauldron')?.textContent).toContain('(1, 0)');
        expect(q('rank-trial-option-2-0')?.textContent).toContain('(2, 0)');
        expect(q('rank-trial-option-0-1')?.textContent).toContain('(0, 1)');
        expect(container.textContent).toContain('1 из 2');

        click(q('rank-trial-option-2-0'));
        expect(q('rank-trial-feedback')?.dataset.correct).toBe('false');
        expect(q('rank-trial-feedback')?.textContent).toContain('усиливает существующий вкус');
        expect(container.textContent).toContain('1 из 2');
        expect(q('rank-trial-continue')).toBeNull();                         // дальше — только после успеха
        expect((q('rank-trial-option-0-1') as HTMLButtonElement).disabled).toBe(false);

        click(q('rank-trial-option-0-1'));
        expect(q('rank-trial-feedback')?.dataset.correct).toBe('true');
        expect(q('rank-trial-feedback')?.textContent).toContain('повышает ранг с 1 до 2');
        expect(container.textContent).toContain('2 из 2');

        click(q('rank-trial-continue'));
        expect(q('rank-trial')).toBeNull();
        expect(container.textContent).toContain(level.title);                // обычный уровень
        expect(container.textContent).toContain(`0 из ${level.dimension}`);  // котёл уровня пуст: пример его не тронул
        expect(container.textContent).toContain('ОСЕЧКИ');
        expect(h.onPick).not.toHaveBeenCalled();
        expect(h.onComplete).not.toHaveBeenCalled();
        expect(h.onRestart).not.toHaveBeenCalled();
    });

    it('пример можно пропустить; в той же сессии следующий уровень открывается сразу', () => {
        const h = renderGame();
        click(btn('Понятно, к примеру'));
        click(q('rank-trial-skip'));
        expect(q('rank-trial')).toBeNull();
        expect(container.textContent).toContain(level.title);
        expect(h.onComplete).not.toHaveBeenCalled();

        act(() => root.unmount());
        root = createRoot(container);
        renderGame({ level: RANK_RECIPE_LEVELS[1] });
        expect(q('rank-trial')).toBeNull();
        expect(container.textContent).toContain(RANK_RECIPE_LEVELS[1].title);
    });

    it('«Как играть» запускает пример снова, а начатый уровень сохраняется', () => {
        const h = renderGame();
        click(btn('Понятно, к примеру'));
        click(q('rank-trial-skip'));
        // Ход в обычном уровне — он должен пережить повтор примера.
        click(btn(level.ingredients[0].name));
        expect(h.onPick).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain(`1 из ${level.dimension}`);

        click(container.querySelector('button[aria-label="Как играть"]'));
        click(q('rank-trial-replay'));
        expect(q('rank-trial')).toBeTruthy();
        click(q('rank-trial-option-0-1'));
        click(q('rank-trial-continue'));

        expect(q('rank-trial')).toBeNull();
        expect(container.textContent).toContain(`1 из ${level.dimension}`);
        expect(h.onPick).toHaveBeenCalledTimes(1);                            // пример ходов не добавил
        expect(h.onComplete).not.toHaveBeenCalled();
    });
});

describe('пробный раунд: имена', () => {
    it('имена примера не встречаются среди ингредиентов настоящих уровней', async () => {
        const { INGREDIENT_NAMES } = await import('../../games/rankRecipe/flavors');
        const { TRIAL_LEVEL } = await import('../../games/rankRecipe/trial');
        const real = new Set(INGREDIENT_NAMES.map((n) => n.name));
        for (const ing of TRIAL_LEVEL.ingredients) expect(real.has(ing.name)).toBe(false);
    });
});

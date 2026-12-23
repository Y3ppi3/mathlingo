import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askLessonAI, type LessonAIReply } from '../../api/studentApi';
import LessonAssistant from './LessonAssistant';

vi.mock('../../api/studentApi', () => ({ askLessonAI: vi.fn() }));
vi.mock('../../components/mascot/Chubzik', () => ({ default: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'ru' } }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ask = vi.mocked(askLessonAI);
const onHint = vi.fn();
let root: Root;
let box: HTMLDivElement;

const show = (action: 'hint' | 'mistake') => act(() => root.render(
    <LessonAssistant taskId={5} action={action} answer="7" visit={() => ({ visit_id: 'v', active_ms: 100 })} onHint={onHint} />,
));
const press = () => act(async () => { box.querySelector('button')!.click(); });

beforeEach(() => {
    box = document.createElement('div');
    root = createRoot(box);
    ask.mockReset();
    onHint.mockReset();
});
afterEach(() => act(() => root.unmount()));

describe('LessonAssistant', () => {
    it('спрашивает только по нажатию и показывает ответ как текст', async () => {
        ask.mockResolvedValue({ status: 'ok', text: '<img src=x> x < 5', is_test: true });
        show('hint');
        expect(ask).not.toHaveBeenCalled();
        await press();
        expect(ask.mock.calls[0][0]).toEqual({ action: 'hint', task_id: 5, locale: 'ru', visit_id: 'v', active_ms: 100 });
        expect(box.querySelector('img')).toBeNull();
        expect(box.textContent).toContain('<img src=x> x < 5');
        expect(box.textContent).toContain('assistant.test');
        expect(onHint).toHaveBeenCalledTimes(1);
    });

    it('в разборе ошибки отправляет ответ ученика и не считается подсказкой', async () => {
        ask.mockResolvedValue({ status: 'ok', text: 'объяснение', is_test: false });
        show('mistake');
        await press();
        expect(ask.mock.calls[0][0].answer).toBe('7');
        expect(onHint).not.toHaveBeenCalled();
    });

    it('«Не ждать» отменяет запрос, и опоздавший ответ не показывается', async () => {
        let resolve!: (reply: LessonAIReply) => void;
        ask.mockImplementation(() => new Promise((done) => { resolve = done; }));
        show('hint');
        await press();
        const signal = ask.mock.calls[0][1];
        await press(); // единственная кнопка во время ожидания — «не ждать»
        expect(signal.aborted).toBe(true);
        await act(async () => resolve({ status: 'ok', text: 'поздно', is_test: false }));
        expect(box.textContent).not.toContain('поздно');
        expect(onHint).not.toHaveBeenCalled();
    });

    it('сбой связи — сообщение и повтор', async () => {
        ask.mockRejectedValue(new Error('network'));
        show('hint');
        await press();
        expect(box.textContent).toContain('assistant.unavailable');
        expect(box.querySelector('button')!.textContent).toBe('assistant.again');
    });
});

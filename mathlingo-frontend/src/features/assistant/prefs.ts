// Настройки помощника на устройстве: свёрнут ли он и можно ли предлагать
// подсказку самому. Не персональные данные (ключ mathlingo.assistant).
export interface AssistantPrefs {
    minimized: boolean;
    proactive: boolean;
}

export const ASSISTANT_PREFS_KEY = 'mathlingo.assistant';
const DEFAULTS: AssistantPrefs = { minimized: false, proactive: true };

export function readAssistantPrefs(): AssistantPrefs {
    try {
        const raw = localStorage.getItem(ASSISTANT_PREFS_KEY);
        if (!raw) return DEFAULTS;
        const parsed = JSON.parse(raw) as Partial<AssistantPrefs>;
        return {
            minimized: typeof parsed.minimized === 'boolean' ? parsed.minimized : DEFAULTS.minimized,
            proactive: typeof parsed.proactive === 'boolean' ? parsed.proactive : DEFAULTS.proactive,
        };
    } catch {
        return DEFAULTS;
    }
}

export function writeAssistantPrefs(prefs: AssistantPrefs): void {
    try {
        localStorage.setItem(ASSISTANT_PREFS_KEY, JSON.stringify({ minimized: prefs.minimized, proactive: prefs.proactive }));
    } catch {
        // storage недоступен — настройка действует до перезагрузки.
    }
}

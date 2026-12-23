// src/features/assistant/RestrictedAssistantNote.tsx
//
// Режимы проверки знаний (диагностика навыка, замеры до/после игр): правила
// не меняем — подсказок нет. Чубзик рядом, но нейтральный и неподвижный,
// без реакций на ответы: реакция на «верно/неверно» раскрывала бы оценку,
// которую эти режимы намеренно не показывают до конца.
import { useTranslation } from 'react-i18next';
import Chubzik from '../../components/mascot/Chubzik';

export default function RestrictedAssistantNote({ className = '' }: { className?: string }) {
    const { t } = useTranslation('assistant');
    return (
        <div
            role="note"
            data-testid="assistant-restricted"
            className={`flex items-center gap-3 rounded-2xl border-2 border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-3 ${className}`}
        >
            <Chubzik emotion="neutral" motion="idle" still decorative size={44} className="flex-shrink-0" />
            <div className="min-w-0 text-sm">
                <div className="font-bold text-gray-900 dark:text-white">{t('restricted.title')}</div>
                <div className="text-gray-500 dark:text-gray-400">{t('restricted.text')}</div>
            </div>
        </div>
    );
}

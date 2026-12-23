import type { LearningStage } from '../../api/studentApi';

/** Экран этапа темы из назначения; retry=1 — пересдача после несданной проверки. */
export function topicPath(stage: LearningStage): string | null {
    const { content } = stage;
    if (content.type !== 'topic') return null;
    // Пройденную диагностику повторно не открываем: новые ответы ничего не меняют.
    if (stage.key === 'diagnostic' && stage.status === 'done') return null;
    const path = `/subject/${content.subject_id}/skill/${content.id}/${stage.key}`;
    return content.retry ? `${path}?retry=1` : path;
}

// src/components/admin/ai/useLoad.ts — загрузка данных раздела с состояниями
// «загрузка / ошибка / данные» и повтором. Ответ устаревшего запроса отбрасывается.
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../../api/learningAdminApi';

export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const seq = useRef(0);
    const reload = useCallback(() => {
        const id = ++seq.current;
        setLoading(true);
        setError(null);
        loader()
            .then((d) => { if (id === seq.current) setData(d); })
            .catch((e) => { if (id === seq.current) setError(errorText(e, '')); })
            .finally(() => { if (id === seq.current) setLoading(false); });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    useEffect(() => { reload(); }, [reload]);
    return { data, error, loading, reload, setData };
}

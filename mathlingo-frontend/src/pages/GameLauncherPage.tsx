// src/pages/GameLauncherPage.tsx
import { useEffect, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api, getGameCatalog } from '../api/studentApi';
import Button from '../components/ui/Button';

interface GameInfo {
    id: string;
    title: string;
    description: string;
    icon: string;
    mechanicType: 'падение' | 'сборка' | 'лаборатория' | 'приближение' | 'наполнение' | 'наклон';
    subject: 'derivatives' | 'integrals' | 'limits' | 'series' | 'slopefield';
    difficulty: number;
    estimatedTime: number;
}

interface GameMechanicGroup {
    title: string;
    type: string;
    games: GameInfo[];
}

/**
 * Только то, чего в каталоге нет: механика (по ней страница группирует игры),
 * внутренняя тема лаунчера и оценки сложности/времени. Названия, описания и
 * иконки берём из каталога — до 2026-08-02 они лежали здесь копией и, как
 * водится, отстали: игры переименовали в каталоге, а лаунчер продолжал
 * показывать «DerivFall» и «IntegralBuilder».
 *
 * Ключи — id тематических игр каталога. Игра без записи здесь на этой странице
 * просто не покажется (механику для группировки взять неоткуда).
 */
const LAUNCHER_EXTRAS: Record<string, {
    mechanicType: GameInfo['mechanicType'];
    subject: GameInfo['subject'];
    defaultDifficulty: number;
    estimatedTime: number;
}> = {
    'deriv-fall': { mechanicType: 'падение', subject: 'derivatives', defaultDifficulty: 3, estimatedTime: 1 },
    'integral-builder': { mechanicType: 'сборка', subject: 'integrals', defaultDifficulty: 4, estimatedTime: 10 },
    'limits-approach': { mechanicType: 'приближение', subject: 'limits', defaultDifficulty: 3, estimatedTime: 8 },
    'series-filling': { mechanicType: 'наполнение', subject: 'series', defaultDifficulty: 3, estimatedTime: 8 },
    'slope-field': { mechanicType: 'наклон', subject: 'slopefield', defaultDifficulty: 3, estimatedTime: 8 },
};

const GameLauncherPage = () => {
    const { subjectId, mechanicType } = useParams<{ subjectId: string; mechanicType: string }>();
    const [searchParams] = useSearchParams();
    const difficulty = searchParams.get('difficulty') ? parseInt(searchParams.get('difficulty')!, 10) : undefined;
    const rewardPoints = searchParams.get('reward') ? parseInt(searchParams.get('reward')!, 10) : undefined;
    const navigate = useNavigate();

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [subjectName, setSubjectName] = useState('');
    const [games, setGames] = useState<GameInfo[]>([]);
    const [selectedGame, setSelectedGame] = useState<GameInfo | null>(null);
    const [gameGroups, setGameGroups] = useState<GameMechanicGroup[]>([]);

    const launchGame = (gameId: string) => {
        if (difficulty !== undefined && rewardPoints !== undefined) {
            navigate(`/subject/${subjectId}/game/${gameId}?difficulty=${difficulty}&reward=${rewardPoints}`);
        } else {
            navigate(`/subject/${subjectId}/game/${gameId}`);
        }
    };

    const handleBack = () => navigate(`/subject/${subjectId}/map`);

    useEffect(() => {
        const fetchSubjectAndGames = async () => {
            if (!subjectId) return;
            try {
                setLoading(true);

                const subjectResponse = await api.get(`/api/subjects/${subjectId}`);
                setSubjectName(subjectResponse.data.name);

                const subjectNameLower = subjectResponse.data.name.toLowerCase();
                let subjectTheme: 'derivatives' | 'integrals' | 'limits' | 'series';

                if (subjectNameLower.includes('предел')) {
                    subjectTheme = 'limits';
                } else if (subjectNameLower.includes('ряд')) {
                    subjectTheme = 'series';
                } else if (subjectNameLower.includes('производн') || subjectNameLower.includes('дифференц') || subjectId === '1') {
                    subjectTheme = 'derivatives';
                } else {
                    subjectTheme = 'integrals';
                }

                // MathLab: Производные/Интегралы архивированы (R4) — см.
                // gameMockData.ts. «Падение производных»/«Сборка интегралов»
                // уже покрывают эти темы своими механиками.
                const catalog = await getGameCatalog();
                const availableGames: GameInfo[] = catalog
                    .filter((entry) => entry.launch.kind === 'subject' && LAUNCHER_EXTRAS[entry.id])
                    .map((entry) => {
                        const extra = LAUNCHER_EXTRAS[entry.id];
                        return {
                            id: entry.id,
                            title: entry.title,
                            description: entry.description,
                            icon: entry.icon,
                            mechanicType: extra.mechanicType,
                            subject: extra.subject,
                            difficulty: difficulty ?? extra.defaultDifficulty,
                            estimatedTime: extra.estimatedTime,
                        };
                    });

                // "Приближение"/"Наполнение"/"Наклон" (limits/series/slopefield)
                // не привязаны ни к какому Subject в модели данных (skill_id =
                // null у их GameScenario — играются "без темы", см.
                // GameScenariosPanel.tsx) — в БД вообще нет предмета с именем
                // "Пределы"/"Ряды"/"Диф. уравнения", поэтому subjectTheme для
                // них никогда не совпадёт ни на одном реальном предмете.
                // Показываем их всегда, независимо от темы — иначе эти игры
                // физически недостижимы через выбор игры по предмету.
                const STANDALONE_SUBJECTS: GameInfo['subject'][] = ['limits', 'series', 'slopefield'];
                let filteredGames = availableGames.filter(g =>
                    g.subject === subjectTheme || STANDALONE_SUBJECTS.includes(g.subject)
                );

                if (mechanicType) {
                    const mechanicMap: Record<string, string> = {
                        fall: 'падение',
                        builder: 'сборка',
                        lab: 'лаборатория',
                    };
                    const mapped = mechanicMap[mechanicType];
                    if (mapped) filteredGames = filteredGames.filter(g => g.mechanicType === mapped);
                }

                const mechanicTypes = [...new Set(filteredGames.map(g => g.mechanicType))];
                const groupedGames: GameMechanicGroup[] = mechanicTypes.map(type => ({
                    title: type === 'падение' ? 'Игры на быструю реакцию'
                        : type === 'сборка'  ? 'Игры на конструирование'
                            : type === 'лаборатория' ? 'Исследовательские игры'
                                : (type === 'приближение' || type === 'наполнение' || type === 'наклон') ? 'Игры на визуальную интуицию'
                                    : 'Другие игры',
                    type,
                    games: filteredGames.filter(g => g.mechanicType === type),
                }));

                setGames(filteredGames);
                setGameGroups(groupedGames);
                if (filteredGames.length === 1) setSelectedGame(filteredGames[0]);
            } catch {
                setError('Не удалось загрузить данные. Попробуйте позже.');
            } finally {
                setLoading(false);
            }
        };

        fetchSubjectAndGames();
    }, [subjectId, mechanicType, difficulty]);

    // — Loading —
    if (loading) {
        return (
            <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
                <div className="container mx-auto px-4 py-8 mt-16 flex justify-center items-center h-96">
                    <div className="flex items-center gap-3 text-gray-400 dark:text-gray-500 transition-colors">
                        <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                        Загрузка...
                    </div>
                </div>
            </div>
        );
    }

    // — Error —
    if (error) {
        return (
            <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
                <div className="container mx-auto px-4 py-8 mt-16">
                    <div className="card-soft p-8 text-center">
                        <p className="text-cardinal text-lg font-bold mb-4">{error}</p>
                        <Button onClick={handleBack}>Вернуться к карте</Button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
            <div className="container mx-auto px-4 py-8 mt-16">
                <div className="card-soft overflow-hidden">
                    <div className="p-6">

                        {/* Шапка */}
                        <div className="mb-6">
                            <Button variant="outline" onClick={handleBack} className="mb-4">
                                ← Вернуться к карте
                            </Button>
                            <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white transition-colors">
                                {mechanicType
                                    ? `Игры типа "${mechanicType}" по теме "${subjectName}"`
                                    : `Игры по теме ${subjectName}`}
                            </h1>
                        </div>

                        {/* Баннер настроек */}
                        {difficulty !== undefined && rewardPoints !== undefined && (
                            <div className="mb-6 p-4 bg-macaw/10 border-2 border-macaw/30 rounded-2xl transition-colors">
                                <h2 className="text-base font-extrabold text-macaw-shade dark:text-macaw mb-2 transition-colors">
                                    Выбранные настройки:
                                </h2>
                                <div className="flex gap-6 text-sm">
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-bee">★</span>
                                        <span className="text-gray-700 dark:text-gray-300 transition-colors">
                                            Сложность: {difficulty}/5
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span>🏆</span>
                                        <span className="text-gray-700 dark:text-gray-300 transition-colors">
                                            Награда: {rewardPoints} очков
                                        </span>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Нет игр */}
                        {games.length === 0 ? (
                            <div className="text-center py-12">
                                <p className="text-gray-400 dark:text-gray-500 mb-4 transition-colors">
                                    К сожалению, игры не найдены.
                                </p>
                                <Button onClick={handleBack}>Вернуться к карте</Button>
                            </div>
                        ) : (
                            <div>
                                {gameGroups.map((group) => (
                                    <div key={group.type} className="mb-8">
                                        <h2 className="text-lg font-extrabold mb-4 text-gray-900 dark:text-white transition-colors">
                                            {group.title}
                                        </h2>
                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                                            {group.games.map((game) => (
                                                <div
                                                    key={game.id}
                                                    onClick={() => setSelectedGame(game)}
                                                    className={`p-6 rounded-3xl cursor-pointer transition-all hover:-translate-y-1 border-2 shadow-card ${
                                                        selectedGame?.id === game.id
                                                            ? 'border-brand bg-brand/5 dark:bg-brand/10'
                                                            : 'border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-brand/60 dark:hover:border-brand/60'
                                                    }`}
                                                >
                                                    <div className="flex items-center gap-3 mb-3">
                                                        <span className="text-3xl">{game.icon}</span>
                                                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white transition-colors">
                                                            {game.title}
                                                        </h3>
                                                    </div>
                                                    <p className="text-sm text-gray-500 dark:text-gray-400 mb-4 transition-colors">
                                                        {game.description}
                                                    </p>
                                                    <div className="flex justify-between text-xs text-gray-400 dark:text-gray-500 mb-4 transition-colors">
                                                        <span className="text-bee">{Array(game.difficulty).fill('★').join('')}</span>
                                                        <span>~{game.estimatedTime} мин</span>
                                                    </div>
                                                    <button
                                                        className="btn-3d w-full bg-feather hover:brightness-105 border-feather-shade text-white text-sm py-2 focus-visible:ring-feather-light"
                                                        onClick={(e) => { e.stopPropagation(); launchGame(game.id); }}
                                                    >
                                                        Быстрый запуск
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}

                                <div className="flex justify-center mt-8">
                                    <Button
                                        onClick={() => selectedGame && launchGame(selectedGame.id)}
                                        disabled={!selectedGame}
                                        className="px-8 py-3 text-lg"
                                    >
                                        {selectedGame ? `Начать игру "${selectedGame.title}"` : 'Выберите игру'}
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default GameLauncherPage;
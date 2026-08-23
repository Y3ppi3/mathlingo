import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { FirstMoveSteps, TeachesNote } from './GameGuideParts';

// Интерфейс для задания на интеграл
interface IntegralProblem {
  id: string;
  question: string;
  solutionPieces: string[];
  distractors: string[];
  difficulty: 'easy' | 'medium' | 'hard';
}

// Интерфейс для фрагмента решения
interface SolutionPiece {
  id: string;
  text: string;
  isCorrect: boolean;
}

// Интерфейс для пропсов компонента
interface IntegralBuilderProps {
  initialDifficulty?: number;
  timeLimit?: number;
  problemsSource: IntegralProblem[];
  onComplete?: (score: number, maxScore: number) => void;
}

const IntegralBuilder: React.FC<IntegralBuilderProps> = ({
                                                           initialDifficulty = 3,
                                                           timeLimit = 300,
                                                           problemsSource,
                                                           onComplete
                                                         }) => {
  const [currentProblem, setCurrentProblem] = useState<IntegralProblem | null>(null);
  const [userSolution, setUserSolution] = useState<SolutionPiece[]>([]);
  const [availablePieces, setAvailablePieces] = useState<SolutionPiece[]>([]);
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [gameStarted, setGameStarted] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [difficultyLevel, setDifficultyLevel] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [timeRemaining, setTimeRemaining] = useState(timeLimit);
  const [problemBank, setProblemBank] = useState<IntegralProblem[]>([]);
  const [problemsCompleted, setProblemsCompleted] = useState(0);

  const timerRef = React.useRef<NodeJS.Timeout | null>(null);
  // Защита от двойного вызова endGame()/onComplete: раньше endGame()
  // вызывался прямо внутри updater-функции setTimeRemaining — под React
  // StrictMode такие updater'ы могут быть вызваны дважды за один рендер
  // (см. тот же баг в DerivFall.tsx, найденный по дублирующимся попыткам
  // submit-attempt в проде).
  const gameEndedRef = React.useRef(false);

  // Загрузка проблем из источника
  useEffect(() => {
    setProblemBank(problemsSource);
  }, [problemsSource]);

  // Настройка уровня сложности в зависимости от переданного значения
  useEffect(() => {
    if (initialDifficulty <= 2) {
      setDifficultyLevel('easy');
    } else if (initialDifficulty >= 5) {
      setDifficultyLevel('hard');
    } else {
      setDifficultyLevel('medium');
    }
  }, [initialDifficulty]);

  // Начать новую игру
  const startGame = () => {
    setScore(0);
    setGameOver(false);
    setGameStarted(true);
    setTimeRemaining(timeLimit);
    setProblemsCompleted(0);
    gameEndedRef.current = false;

    // Запустить таймер игры — только чистое вычисление следующего
    // состояния, endGame() вызывается из эффекта ниже (см. gameEndedRef).
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setTimeRemaining(prev => Math.max(0, prev - 1));
    }, 1000);

    loadNewProblem();
  };

  useEffect(() => {
    if (gameStarted && !gameOver && timeRemaining <= 0) endGame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeRemaining, gameStarted, gameOver]);

  // Завершить игру
  const endGame = () => {
    if (gameEndedRef.current) return;
    gameEndedRef.current = true;

    setGameOver(true);
    setGameStarted(false);
    setFeedback('Время истекло!');

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (onComplete) {
      // Максимально возможное количество решенных задач зависит от сложности
      const maxPossibleScore = problemsCompleted * 10 + 10; // Текущий счет + потенциальная текущая задача
      onComplete(score, maxPossibleScore);
    }
  };

  // Загрузить новую задачу
  const loadNewProblem = () => {
    // Фильтруем задачи по текущему уровню сложности
    const filteredProblems = problemBank.filter(p => {
      if (difficultyLevel === 'easy') return p.difficulty === 'easy';
      if (difficultyLevel === 'medium') return p.difficulty === 'easy' || p.difficulty === 'medium';
      return true; // Для сложного уровня берем все задачи
    });

    if (filteredProblems.length === 0) {
      setFeedback('Нет доступных заданий для текущего уровня сложности');
      return;
    }

    const randomIndex = Math.floor(Math.random() * filteredProblems.length);
    const problem = filteredProblems[randomIndex];
    setCurrentProblem(problem);

    // Создать и перемешать доступные фрагменты (решение + отвлекающие варианты)
    const pieces: SolutionPiece[] = [
      ...problem.solutionPieces.map(piece => ({
        id: `sol-${Math.random()}`,
        text: piece,
        isCorrect: true
      })),
      ...problem.distractors.map(piece => ({
        id: `dis-${Math.random()}`,
        text: piece,
        isCorrect: false
      }))
    ];

    // Перемешивание Fisher-Yates
    for (let i = pieces.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
    }

    setAvailablePieces(pieces);
    setUserSolution([]);
    setFeedback('');
  };

  // Добавить фрагмент в решение
  const addToSolution = (piece: SolutionPiece) => {
    setUserSolution(prev => [...prev, piece]);
    setAvailablePieces(prev => prev.filter(p => p.id !== piece.id));
  };

  // Убрать фрагмент из решения
  const removeFromSolution = (index: number) => {
    const piece = userSolution[index];
    setAvailablePieces(prev => [...prev, piece]);
    setUserSolution(prev => prev.filter((_, i) => i !== index));
  };

  // Проверить решение пользователя
  const checkSolution = () => {
    if (!currentProblem || userSolution.length === 0) {
      setFeedback('Пожалуйста, составьте решение');
      return;
    }

    // Проверка, содержит ли решение все правильные фрагменты и не содержит ли неправильных
    const hasAllCorrectPieces = currentProblem.solutionPieces.every(correctPiece =>
        userSolution.some(piece => piece.text === correctPiece && piece.isCorrect)
    );

    const hasNoIncorrectPieces = userSolution.every(piece => piece.isCorrect);

    if (hasAllCorrectPieces && hasNoIncorrectPieces &&
        userSolution.length === currentProblem.solutionPieces.length) {
      setFeedback('Правильно! Отлично!');
      setScore(prev => prev + 10);
      setProblemsCompleted(prev => prev + 1);

      // Загрузить следующую задачу через небольшую задержку
      setTimeout(loadNewProblem, 1500);
    } else {
      setFeedback('Не совсем верно. Попробуйте еще раз!');
    }
  };

  // Сбросить текущую задачу
  const resetProblem = () => {
    // Вернуть все фрагменты в доступные
    const allPieces = [...userSolution, ...availablePieces];
    setAvailablePieces(allPieces);
    setUserSolution([]);
    setFeedback('');
  };

  // Очистка интервалов при размонтировании
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  // Форматирование времени
  const formatTime = (seconds: number): string => {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds < 10 ? '0' : ''}${remainingSeconds}`;
  };

  return (
      <div className="w-full h-full flex flex-col bg-white dark:bg-gray-900 rounded-2xl overflow-hidden transition-colors">
        <div className="px-4 py-3 flex items-center justify-between bg-gray-50 dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700 transition-colors">
          <div className="flex items-center gap-6 text-sm">
            <div className="text-gray-700 dark:text-gray-200 font-bold">
              Счёт: <span className="text-brand">{score}</span>
            </div>
            <div className="text-gray-700 dark:text-gray-200 font-bold">
              Задач решено: <span className="text-feather-shade dark:text-feather">{problemsCompleted}</span>
            </div>
            <div className="text-fox font-bold">
              {formatTime(timeRemaining)}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="text-xs text-gray-400 dark:text-gray-500">Сложность:</div>
            <div className="px-2.5 py-1 rounded-full text-xs font-bold bg-brand/10 text-brand dark:text-brand-light">
              {difficultyLevel === 'easy' ? 'Легкая' : difficultyLevel === 'medium' ? 'Средняя' : 'Сложная'}
            </div>
          </div>
        </div>

        {(!gameStarted || gameOver) ? (
            <div className="flex-1 flex items-center justify-center p-4">
              <div className="text-center card-soft p-6 max-w-md mx-auto animate-pop-in">
                <div className="brand-icon-badge w-16 h-16 mb-4 mx-auto">
                  <span className="text-2xl text-white font-serif leading-none">∫</span>
                </div>
                <h2 className="text-xl mb-3 font-extrabold text-gray-900 dark:text-white">
                  {gameOver ? 'Игра окончена!' : 'Собираем интегралы'}
                </h2>
                {gameOver ? (
                    <p className="mb-6 text-xl text-gray-900 dark:text-white">
                      Итоговый счёт: <span className="font-extrabold text-brand">{score}</span>
                    </p>
                ) : (
                    <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">
                      Собирайте фрагменты по порядку, чтобы составить правильное решение интеграла.
                    </p>
                )}
                {!gameOver && (
                <div className="mb-5 text-left">
                    <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">С чего начать</p>
                    <FirstMoveSteps gameId="integral-builder" />
                    <TeachesNote gameId="integral-builder" />
                </div>
                )}
                <button
                    className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white px-6 py-3 focus-visible:ring-feather-light"
                    onClick={startGame}
                >
                  {gameOver ? 'Играть снова' : 'Начать игру'}
                </button>
              </div>
            </div>
        ) : (
            <div className="flex-1 p-6 overflow-auto">
              <div className="mb-8 text-center">
                <p className="text-sm text-gray-400 dark:text-gray-500 mb-2">Вычислите:</p>
                <div className="text-3xl font-extrabold py-4 text-gray-900 dark:text-white">
                  {currentProblem?.question}
                </div>
              </div>

              <div className="mb-8">
                <h3 className="text-sm mb-3 font-bold text-gray-500 dark:text-gray-400">Ваше решение:</h3>
                <div className="min-h-24 p-4 bg-gray-50 dark:bg-gray-800 rounded-2xl flex flex-wrap gap-2 items-center justify-center border-2 border-dashed border-gray-200 dark:border-gray-700">
                  {userSolution.length === 0 ? (
                      <div className="text-gray-400 dark:text-gray-500 italic text-sm">
                        Нажимайте на фрагменты ниже, чтобы собрать решение
                      </div>
                  ) : (
                      <div className="flex flex-wrap gap-2 justify-center">
                        {userSolution.map((piece, index) => (
                            <motion.div
                                key={piece.id}
                                className="bg-macaw text-white px-4 py-2 rounded-xl cursor-pointer font-bold shadow-sm"
                                whileHover={{ scale: 1.05 }}
                                whileTap={{ scale: 0.98 }}
                                onClick={() => removeFromSolution(index)}
                            >
                              {piece.text}
                            </motion.div>
                        ))}
                      </div>
                  )}
                </div>
              </div>

              <div className="mb-8">
                <h3 className="text-sm mb-3 font-bold text-gray-500 dark:text-gray-400">Доступные фрагменты:</h3>
                <div className="p-4 bg-gray-50 dark:bg-gray-800 rounded-2xl flex flex-wrap gap-3 justify-center">
                  {availablePieces.map(piece => (
                      <motion.div
                          key={piece.id}
                          className="bg-brand-accent text-white px-4 py-2 rounded-xl cursor-pointer font-bold shadow-sm"
                          whileHover={{ scale: 1.05 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => addToSolution(piece)}
                      >
                        {piece.text}
                      </motion.div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 mt-6">
                <button
                    className="btn-3d bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-200 dark:border-gray-600 text-sm text-gray-700 dark:text-gray-100 px-4 py-2 focus-visible:ring-gray-300"
                    onClick={resetProblem}
                >
                  Сбросить
                </button>

                <div className={`text-center text-sm py-2 font-bold ${feedback.includes('Правильно') ? 'text-feather-shade dark:text-feather' : feedback ? 'text-fox' : ''}`}>
                  {feedback}
                </div>

                <button
                    className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm px-4 py-2 focus-visible:ring-feather-light"
                    onClick={checkSolution}
                >
                  Проверить
                </button>
              </div>
            </div>
        )}
      </div>
  );
};

export default IntegralBuilder;
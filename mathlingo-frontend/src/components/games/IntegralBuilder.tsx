import React, { useState, useEffect } from 'react';
import { RulesFooter, RulesHelpButton, RulesModal, RulesResumeButton } from './RulesModal';
import { motion } from 'framer-motion';
import { FirstMoveSteps, TeachesNote, IntroActions } from './GameGuideParts';
import { integralHint } from '../../games/integralBuilder/hint';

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
  const [feedbackTone, setFeedbackTone] = useState<'ok' | 'error' | null>(null);
  // Куда перевести фокус после перемещения фрагмента: id фрагмента или «Проверить».
  // Кнопка, на которой стоял фокус, исчезает из своего списка — без этого
  // фокус падал бы на <body>, и с клавиатуры пришлось бы начинать с начала.
  const pendingFocus = React.useRef<string | null>(null);
  const boardRef = React.useRef<HTMLDivElement | null>(null);
  const checkRef = React.useRef<HTMLButtonElement | null>(null);
  const feedbackRef = React.useRef<HTMLDivElement | null>(null);
  // Подсказка стоит под кнопками: на телефоне это ниже края экрана — докручиваем.
  const [feedbackSeq, setFeedbackSeq] = useState(0);
  const [gameStarted, setGameStarted] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [difficultyLevel, setDifficultyLevel] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [timeRemaining, setTimeRemaining] = useState(timeLimit);
  const [problemBank, setProblemBank] = useState<IntegralProblem[]>([]);
  const [problemsCompleted, setProblemsCompleted] = useState(0);
  // Правила посреди раунда («?»): пока открыты, таймер стоит, собранное — на месте.
  const [showRules, setShowRules] = useState(false);
  const rulesOpenRef = React.useRef(false);
  rulesOpenRef.current = showRules;
  // Следующая задача после верного ответа ждёт, пока правила закроют.
  const nextPendingRef = React.useRef(false);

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
      if (rulesOpenRef.current) return;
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
    setFeedbackTone(null);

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
    setFeedbackTone(null);
  };

  // Добавить фрагмент в решение. Фокус — на соседний доступный фрагмент,
  // а когда их не осталось — на «Проверить».
  const addToSolution = (piece: SolutionPiece) => {
    const index = availablePieces.findIndex(p => p.id === piece.id);
    const rest = availablePieces.filter(p => p.id !== piece.id);
    pendingFocus.current = (rest[index] ?? rest[index - 1])?.id ?? 'check';
    setUserSolution(prev => [...prev, piece]);
    setAvailablePieces(rest);
  };

  // Убрать фрагмент из решения. Фокус — на соседний фрагмент решения, а если
  // решение опустело — на вернувшийся фрагмент среди доступных.
  const removeFromSolution = (index: number) => {
    const piece = userSolution[index];
    const rest = userSolution.filter((_, i) => i !== index);
    pendingFocus.current = (rest[index] ?? rest[index - 1])?.id ?? piece.id;
    setAvailablePieces(prev => [...prev, piece]);
    setUserSolution(rest);
  };

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    if (target === 'check') {
      checkRef.current?.focus();
      return;
    }
    // id вида «sol-0.123»: сравниваем dataset, а не строим селектор с точкой.
    const buttons = boardRef.current?.querySelectorAll<HTMLButtonElement>('[data-piece-id]') ?? [];
    [...buttons].find(b => b.dataset.pieceId === target)?.focus();
  }, [userSolution, availablePieces]);

  // Проверить решение пользователя
  const checkSolution = () => {
    if (!currentProblem || userSolution.length === 0) {
      setFeedback('Пожалуйста, составьте решение');
      setFeedbackTone('error');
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
      setFeedbackTone('ok');
      setScore(prev => prev + 10);
      setProblemsCompleted(prev => prev + 1);

      // Загрузить следующую задачу через небольшую задержку
      setTimeout(() => {
        if (rulesOpenRef.current) { nextPendingRef.current = true; return; }
        loadNewProblem();
      }, 1500);
    } else {
      // Собранное остаётся на месте: подсказка говорит, что поправить.
      setFeedback(`Не совсем верно. ${integralHint(currentProblem, userSolution)}`);
      setFeedbackTone('error');
      setFeedbackSeq(n => n + 1);
    }
  };

  // Сбросить текущую задачу
  const resetProblem = () => {
    // Вернуть все фрагменты в доступные
    const allPieces = [...userSolution, ...availablePieces];
    setAvailablePieces(allPieces);
    setUserSolution([]);
    setFeedback('');
    setFeedbackTone(null);
  };

  useEffect(() => {
    if (feedbackSeq > 0) feedbackRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [feedbackSeq]);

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


  const closeRules = () => {
    rulesOpenRef.current = false;
    setShowRules(false);
    if (nextPendingRef.current) { nextPendingRef.current = false; loadNewProblem(); }
  };

  // Правила — одни и те же на стартовом экране и в окне «?» посреди раунда.
  const rulesText = (
      <>
        <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">
          Собирайте фрагменты по порядку, чтобы составить правильное решение интеграла.
        </p>
        <div className="mb-5 text-left">
          <p className="mb-2 text-sm font-bold text-gray-900 dark:text-white">С чего начать</p>
          <FirstMoveSteps gameId="integral-builder" />
          <TeachesNote gameId="integral-builder" />
        </div>
      </>
  );
  return (
      <div className="w-full h-full flex flex-col bg-white dark:bg-gray-900 rounded-2xl overflow-hidden transition-colors">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-y-2 bg-gray-50 dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700 transition-colors">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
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
            {gameStarted && !gameOver && <RulesHelpButton onClick={() => setShowRules(true)} />}
          </div>
        </div>

        {showRules && (
            <RulesModal onClose={closeRules}>
              <h3 className="mb-3 text-lg font-extrabold text-gray-900 dark:text-white">Собираем интегралы</h3>
              {rulesText}
              <RulesFooter>
                <RulesResumeButton onClick={closeRules} />
              </RulesFooter>
            </RulesModal>
        )}

        {(!gameStarted || gameOver) ? (
            // Стартовый экран с правилами прокручивается сам, если выше поля.
            <div className="flex-1 min-h-0 flex overflow-y-auto overscroll-contain p-4">
              <div className="m-auto text-center card-soft p-6 max-w-md w-full animate-pop-in">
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
                ) : rulesText}
                <IntroActions className="-bottom-4 -mx-6 -mb-6 px-6 bg-white dark:bg-gray-800">
                    <button
                        className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white px-6 py-3 focus-visible:ring-feather-light"
                        onClick={startGame}
                    >
                      {gameOver ? 'Играть снова' : 'Начать игру'}
                    </button>
                </IntroActions>
              </div>
            </div>
        ) : (
            <div className="flex-1 p-6 overflow-auto" ref={boardRef}>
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
                        Нажимайте на фрагменты ниже (или Tab и Enter / Пробел), чтобы собрать решение
                      </div>
                  ) : (
                      <div className="flex flex-wrap gap-2 justify-center">
                        {userSolution.map((piece, index) => (
                            <motion.button
                                type="button"
                                key={piece.id}
                                data-piece-id={piece.id}
                                aria-label={`Убрать «${piece.text}» из решения`}
                                className="bg-macaw text-white px-4 py-2 rounded-xl cursor-pointer font-bold shadow-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-macaw-light focus-visible:ring-offset-2"
                                whileHover={{ scale: 1.05 }}
                                whileTap={{ scale: 0.98 }}
                                onClick={() => removeFromSolution(index)}
                            >
                              {piece.text}
                            </motion.button>
                        ))}
                      </div>
                  )}
                </div>
              </div>

              <div className="mb-8">
                <h3 className="text-sm mb-3 font-bold text-gray-500 dark:text-gray-400">Доступные фрагменты:</h3>
                <div className="p-4 bg-gray-50 dark:bg-gray-800 rounded-2xl flex flex-wrap gap-3 justify-center">
                  {availablePieces.map(piece => (
                      <motion.button
                          type="button"
                          key={piece.id}
                          data-piece-id={piece.id}
                          aria-label={`Добавить «${piece.text}» в решение`}
                          className="bg-brand-accent text-white px-4 py-2 rounded-xl cursor-pointer font-bold shadow-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-light focus-visible:ring-offset-2"
                          whileHover={{ scale: 1.05 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => addToSolution(piece)}
                      >
                        {piece.text}
                      </motion.button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 mt-6">
                <button
                    type="button"
                    className="btn-3d bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-200 dark:border-gray-600 text-sm text-gray-700 dark:text-gray-100 px-4 py-2 focus-visible:ring-gray-300"
                    onClick={resetProblem}
                >
                  Сбросить
                </button>

                <button
                    ref={checkRef}
                    type="button"
                    className="btn-3d bg-feather hover:brightness-105 border-feather-shade text-white text-sm px-4 py-2 focus-visible:ring-feather-light"
                    onClick={checkSolution}
                >
                  Проверить
                </button>
              </div>

              {/* Под кнопками, а не между ними: подсказка к ошибке бывает в две строки. */}
              <div
                  ref={feedbackRef}
                  role="status"
                  aria-live="polite"
                  data-testid="ib-feedback"
                  data-tone={feedbackTone ?? undefined}
                  className={`mt-4 min-h-[1.5rem] text-center text-sm font-bold ${
                    feedbackTone === 'ok' ? 'text-feather-shade dark:text-feather' : feedbackTone === 'error' ? 'text-fox' : ''
                  }`}
              >
                {feedback}
              </div>
            </div>
        )}
      </div>
  );
};

export default IntegralBuilder;
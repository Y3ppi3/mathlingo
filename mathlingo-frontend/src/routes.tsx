// routes.tsx (обновленный)
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { JSX, lazy, Suspense, useEffect } from "react";
import { noteGameEntry } from "./utils/catalogReturn";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Register from "./pages/Register";
import FeatureGate from "./features/flags/FeatureGate";
import Dashboard from "./pages/Dashboard";
import LogoutPage from "./pages/LogoutPage";
import AdventureMapPage from "./pages/AdventureMapPage";
import ProfilePage from "./pages/ProfilePage";
import ProfileSettingsPage from "./pages/ProfileSettingsPage";
import NotFound from "./pages/NotFound";
import ProtectedRoute from "./components/ProtectedRoute";
import { hasAdminSession } from "./utils/adminSession";

// Низкочастотные экраны (R4) — тоже не нужны в основном бандле.
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const AccountDeactivatedPage = lazy(() => import("./pages/AccountDeactivatedPage"));

// R4: весь admin-поддерево и игровые компоненты (katex/mathjs/recharts/
// dnd-kit/framer-motion) грузились уже на экране логина — эти маршруты
// не нужны студенту/гостю. React.lazy выносит их в отдельные чанки,
// подгружаемые только при заходе на конкретный маршрут.
const DiagnosticSolver = lazy(() => import("./components/adventure/DiagnosticSolver"));
const PilotSet = lazy(() => import("./components/learning/PilotSet"));
const GamificationPanel = lazy(() => import("./components/admin/GamificationPanel"));
const GameLauncherPage = lazy(() => import("./pages/GameLauncherPage"));
import AssignmentNotice from './components/learning/AssignmentNotice';
const GamePage = lazy(() => import("./pages/GamePage"));
// Матричные мини-игры (Фаза 0) — отдельный хаб верхнего уровня /games, не
// привязанный к subject: семейство живёт своим набором игр вне subject-навигации.
const GamesHubPage = lazy(() => import("./pages/GamesHubPage"));
const MatrixGameStubPage = lazy(() => import("./pages/MatrixGameStubPage"));
const GaussJordanGamePage = lazy(() => import("./pages/GaussJordanGamePage"));
const EigenArrowGamePage = lazy(() => import("./pages/EigenArrowGamePage"));
const BreachEchelonGamePage = lazy(() => import("./pages/BreachEchelonGamePage"));
const RankRecipeGamePage = lazy(() => import("./pages/RankRecipeGamePage"));
const BasisEmpireGamePage = lazy(() => import("./pages/BasisEmpireGamePage"));
const QuizPage = lazy(() => import("./pages/QuizPage"));
const LeaderboardPage = lazy(() => import("./pages/LeaderboardPage"));

// Школьные игры (Ф4) — живут на /games/{id} через InternalGameRoute.
const BalanceScalesGamePage = lazy(() => import("./pages/BalanceScalesGamePage"));
const NumberLineGamePage = lazy(() => import("./pages/NumberLineGamePage"));
const SpeedMathGamePage = lazy(() => import("./pages/SpeedMathGamePage"));

// Математический анализ, производные — тоже /games/{id}.
const VelocityRunGamePage = lazy(() => import("./pages/VelocityRunGamePage"));
const GrowthGardenGamePage = lazy(() => import("./pages/GrowthGardenGamePage"));

// Математический анализ, интегралы — тоже /games/{id}.
const RainBracketGamePage = lazy(() => import("./pages/RainBracketGamePage"));
const IntegratorShieldGamePage = lazy(() => import("./pages/IntegratorShieldGamePage"));

// Математический анализ, ряды — тоже /games/{id}.
const ConvergenceSolitaireGamePage = lazy(() => import("./pages/ConvergenceSolitaireGamePage"));
const ExposureFrameGamePage = lazy(() => import("./pages/ExposureFrameGamePage"));
const InfiniteDescentGamePage = lazy(() => import("./pages/InfiniteDescentGamePage"));
const InfiniteDeckGamePage = lazy(() => import("./pages/InfiniteDeckGamePage"));
const LimitReachGamePage = lazy(() => import("./pages/LimitReachGamePage"));
const BrakeLineGamePage = lazy(() => import("./pages/BrakeLineGamePage"));
const WindThrowGamePage = lazy(() => import("./pages/WindThrowGamePage"));
const TangentBeatGamePage = lazy(() => import("./pages/TangentBeatGamePage"));

// Курс подготовки к ЕГЭ/ОГЭ (Ф3): карта курса по номерам заданий + тренажёр.
const ExamCoursePage = lazy(() => import("./pages/ExamCoursePage"));
const ExamTrainerPage = lazy(() => import("./pages/ExamTrainerPage"));

// Платформа репетиторов (Фаза 1): маркетплейс + кабинет репетитора.
const TutorsMarketplacePage = lazy(() => import("./pages/TutorsMarketplacePage"));
const TutorDashboardPage = lazy(() => import("./pages/TutorDashboardPage"));
// Фаза 2: прогресс ученика глазами репетитора.
const TutorStudentProgressPage = lazy(() => import("./pages/TutorStudentProgressPage"));
// Кабинеты преподавателя и вуза, приглашение в группу (docs/ROLES.md).
const TeacherGroupsPage = lazy(() => import("./pages/teacher/TeacherGroupsPage"));
const TeacherGroupPage = lazy(() => import("./pages/teacher/TeacherGroupPage"));
const UniversityPage = lazy(() => import("./pages/teacher/UniversityPage"));
const SubscriptionPage = lazy(() => import("./pages/SubscriptionPage"));
const JoinPage = lazy(() => import("./pages/teacher/JoinPage"));
const OrganizationInvitePage = lazy(() => import("./pages/teacher/OrganizationInvitePage"));
const UniversityGroupPage = lazy(() => import("./pages/teacher/UniversityGroupPage"));
const OnboardingPage = lazy(() => import("./pages/onboarding/OnboardingPage"));
const RolesPanel = lazy(() => import("./components/admin/RolesPanel"));
const TariffsPanel = lazy(() => import("./components/admin/TariffsPanel"));
const TopicsPanel = lazy(() => import("./components/admin/TopicsPanel"));
// Фаза 4: просмотр собственного материала/задачи репетитора.
const TutorMaterialPage = lazy(() => import("./pages/TutorMaterialPage"));

const AdminLogin = lazy(() => import("./pages/AdminLogin"));
const AdminLayout = lazy(() => import("./pages/AdminLayout"));
const AdminTaskForm = lazy(() => import("./pages/AdminTaskForm"));
const OverviewPage = lazy(() => import("./components/admin/learning/OverviewPage"));
const GamesRegistryPanel = lazy(() => import("./components/admin/learning/GamesRegistryPanel"));
const MapsPanel = lazy(() => import("./components/admin/learning/MapsPanel"));
const MapEditor = lazy(() => import("./components/admin/learning/MapEditor"));
const GroupsPanel = lazy(() => import("./components/admin/learning/GroupsPanel").then((m) => ({ default: m.GroupsPanel })));
const GroupDetailPanel = lazy(() => import("./components/admin/learning/GroupsPanel").then((m) => ({ default: m.GroupDetailPanel })));
const AssignmentsPanel = lazy(() => import("./components/admin/learning/AssignmentsPanel").then((m) => ({ default: m.AssignmentsPanel })));
const AssignmentDetailPanel = lazy(() => import("./components/admin/learning/AssignmentsPanel").then((m) => ({ default: m.AssignmentDetailPanel })));
const StudentsPanel = lazy(() => import("./components/admin/learning/StudentsPanel").then((m) => ({ default: m.StudentsPanel })));
const StudentProfilePanel = lazy(() => import("./components/admin/learning/StudentsPanel").then((m) => ({ default: m.StudentProfilePanel })));
const GamePreviewPage = lazy(() => import("./pages/admin/GamePreviewPage"));
const ContentZonePanel = lazy(() => import("./components/admin/ContentZonePanel"));
const UsersPanel = lazy(() => import("./components/admin/UsersPanel"));
const StaffPanel = lazy(() => import("./components/admin/StaffPanel"));
const TutorsPanel = lazy(() => import("./components/admin/TutorsPanel"));
const AuditLogPanel = lazy(() => import("./components/admin/AuditLogPanel"));
const AiQueuePanel = lazy(() => import("./components/admin/AiQueuePanel"));
const AiSection = lazy(() => import("./components/admin/ai/AiSection"));
const AiOverview = lazy(() => import("./components/admin/ai/AiOverview"));
const AiProviders = lazy(() => import("./components/admin/ai/AiProviders"));
const AiModels = lazy(() => import("./components/admin/ai/AiModels"));
const AiRouting = lazy(() => import("./components/admin/ai/AiRouting"));
const AiPrompts = lazy(() => import("./components/admin/ai/AiPrompts"));
const AiTesting = lazy(() => import("./components/admin/ai/AiTesting"));
const AiUsage = lazy(() => import("./components/admin/ai/AiUsage"));
const AiLogs = lazy(() => import("./components/admin/ai/AiLogs"));
const FeatureFlagsPanel = lazy(() => import("./components/admin/platform/FeatureFlagsPanel"));
const FeedbackInboxPanel = lazy(() => import("./components/admin/platform/FeedbackInboxPanel"));
const SystemPanel = lazy(() => import("./components/admin/platform/SystemPanel"));
const SecurityPanel = lazy(() => import("./components/admin/platform/SecurityPanel"));
const QualityPanel = lazy(() => import("./components/admin/QualityPanel"));
const GamesAnalyticsPanel = lazy(() => import("./components/admin/GamesAnalyticsPanel"));
const GameScenariosPanel = lazy(() => import("./components/admin/GameScenariosPanel"));

const RouteFallback = () => (
    <div className="flex items-center justify-center py-24">
        <div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
    </div>
);

// Компонент для защиты маршрутов админа
function AdminProtectedRoute({ children }: { children: JSX.Element }) {
    // Только UX-подсказка: настоящая проверка — сессия admin_token на сервере.
    const isAdmin = hasAdminSession();

    if (!isAdmin) {
        return <Navigate to="/admin/login" />;
    }

    return children;
}

// Диспетчер игр, живущих на внутреннем маршруте /games/{id} (launch.kind =
// "internal"): матричные (Гаусс-Жордан, «Стрелка Судьбы») и школьные (Ф4).
// Заглушка остаётся запасным вариантом на случай будущих незаконченных game_id.
const SCENARIO_GAME_IDS = new Set(['deriv-fall', 'integral-builder', 'limits-approach', 'series-filling', 'slope-field']);

function InternalGameRoute() {
    const { gameId } = useParams<{ gameId: string }>();
    const location = useLocation();
    // Вход в игру не из каталога — «Ко всем играм» откроет каталог сверху.
    useEffect(() => {
        noteGameEntry(location.state);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [gameId]);
    return <>{internalGame(gameId)}<AssignmentNotice /></>;
}

function internalGame(gameId: string | undefined) {
    if (gameId === 'gauss_jordan') return <GaussJordanGamePage />;
    if (gameId === 'eigen_arrow') return <EigenArrowGamePage />;
    if (gameId === 'breach_echelon') return <BreachEchelonGamePage />;
    if (gameId === 'rank_recipe') return <RankRecipeGamePage />;
    if (gameId === 'basis_empire') return <BasisEmpireGamePage />;
    if (gameId === 'balance-scales') return <BalanceScalesGamePage />;
    if (gameId === 'number-line') return <NumberLineGamePage />;
    if (gameId === 'speed-math') return <SpeedMathGamePage />;
    if (gameId === 'velocity_run') return <VelocityRunGamePage />;
    if (gameId === 'growth_garden') return <GrowthGardenGamePage />;
    if (gameId === 'rain_bracket') return <RainBracketGamePage />;
    if (gameId === 'integrator_shield') return <IntegratorShieldGamePage />;
    if (gameId === 'convergence_solitaire') return <ConvergenceSolitaireGamePage />;
    if (gameId === 'exposure_frame') return <ExposureFrameGamePage />;
    if (gameId === 'infinite_descent') return <InfiniteDescentGamePage />;
    if (gameId === 'infinite_deck') return <InfiniteDeckGamePage />;
    if (gameId === 'limit_reach') return <LimitReachGamePage />;
    if (gameId === 'brake_line') return <BrakeLineGamePage />;
    if (gameId === 'wind_throw') return <WindThrowGamePage />;
    if (gameId === 'tangent_beat') return <TangentBeatGamePage />;
    // Сценарные игры: предмет им не нужен, задания — из сценария.
    if (gameId && SCENARIO_GAME_IDS.has(gameId)) return <GamePage />;
    return <MatrixGameStubPage />;
}

// Компонент для перенаправления с task-group на games
function TaskGroupRedirect() {
    const location = useLocation();
    // Извлекаем subjectId из URL
    const subjectId = location.pathname.split('/')[2];

    // Перенаправляем на страницу игр с правильным subjectId
    return <Navigate to={`/subject/${subjectId}/games`} replace />;
}

function AppRoutes() {
    return (
        <Suspense fallback={<RouteFallback />}>
        <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/join" element={<JoinPage />} />
            <Route path="/organization-invite" element={<OrganizationInvitePage />} />
            {/* Сюда ведут уведомления о назначениях; сами назначения — на странице игр. */}
            <Route path="/learning" element={<Navigate to="/games" replace />} />
            <Route path="/subscription" element={<ProtectedRoute><FeatureGate feature="tariffs"><SubscriptionPage /></FeatureGate></ProtectedRoute>} />
            <Route path="/teacher" element={<ProtectedRoute><TeacherGroupsPage /></ProtectedRoute>} />
            <Route path="/teacher/groups/:groupId" element={<ProtectedRoute><TeacherGroupPage /></ProtectedRoute>} />
            <Route path="/university" element={<ProtectedRoute><UniversityPage /></ProtectedRoute>} />
            <Route path="/university/groups/:groupId" element={<ProtectedRoute><UniversityGroupPage /></ProtectedRoute>} />
            <Route path="/onboarding" element={<ProtectedRoute><OnboardingPage /></ProtectedRoute>} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/account-deactivated" element={<AccountDeactivatedPage />} />
            <Route
                path="/dashboard"
                element={
                    <ProtectedRoute>
                        <Dashboard />
                    </ProtectedRoute>
                }
            />
            <Route path="/logout" element={<LogoutPage />} />

            {/* Профиль пользователя */}
            <Route
                path="/profile"
                element={
                    <ProtectedRoute>
                        <ProfilePage />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/profile/settings"
                element={
                    <ProtectedRoute>
                        <ProfileSettingsPage />
                    </ProtectedRoute>
                }
            />

            {/* Маршруты для геймификации */}
            <Route
                path="/subject/:subjectId/map"
                element={
                    <ProtectedRoute>
                        <AdventureMapPage />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/subject/:subjectId/task-group/:taskGroupId"
                element={
                    <ProtectedRoute>
                        <TaskGroupRedirect />
                    </ProtectedRoute>
                }
            />

            {/* Диагностика по теме (R2 task 3) */}
            <Route
                path="/subject/:subjectId/skill/:skillId/diagnostic"
                element={
                    <ProtectedRoute>
                        <DiagnosticSolver />
                    </ProtectedRoute>
                }
            />

            {/* Пилот по производным: доступ проверяет сервер (флаг adaptive_learning) */}
            <Route
                path="/subject/:subjectId/skill/:skillId/practice"
                element={
                    <ProtectedRoute>
                        <PilotSet key="practice" mode="practice" />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/subject/:subjectId/skill/:skillId/recheck"
                element={
                    <ProtectedRoute>
                        <PilotSet key="recheck" mode="recheck" />
                    </ProtectedRoute>
                }
            />

            {/* Новые маршруты для игровых механик */}
            <Route
                path="/subject/:subjectId/games"
                element={
                    <ProtectedRoute>
                        <GameLauncherPage />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/subject/:subjectId/games/:mechanicType"
                element={
                    <ProtectedRoute>
                        <GameLauncherPage />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/subject/:subjectId/game/:gameId"
                element={
                    <ProtectedRoute>
                        <GamePage />
                    </ProtectedRoute>
                }
            />

            {/* Курс ЕГЭ/ОГЭ (Ф3) */}
            <Route
                path="/exam"
                element={
                    <ProtectedRoute>
                        <ExamCoursePage />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/exam/train"
                element={
                    <ProtectedRoute>
                        <ExamTrainerPage />
                    </ProtectedRoute>
                }
            />

            {/* Платформа репетиторов (Фаза 1) */}
            <Route
                path="/tutors"
                element={
                    <ProtectedRoute>
                        <FeatureGate feature="tutors"><TutorsMarketplacePage /></FeatureGate>
                    </ProtectedRoute>
                }
            />
            <Route
                path="/tutors/me"
                element={
                    <ProtectedRoute>
                        <FeatureGate feature="tutors"><TutorDashboardPage /></FeatureGate>
                    </ProtectedRoute>
                }
            />
            <Route
                path="/tutors/students/:studentId"
                element={
                    <ProtectedRoute>
                        <FeatureGate feature="tutors"><TutorStudentProgressPage /></FeatureGate>
                    </ProtectedRoute>
                }
            />
            <Route
                path="/tutors/material/:id"
                element={
                    <ProtectedRoute>
                        <FeatureGate feature="tutors"><TutorMaterialPage /></FeatureGate>
                    </ProtectedRoute>
                }
            />

            {/* Матричные мини-игры (Фаза 0): хаб верхнего уровня + заглушки игр */}
            <Route
                path="/games"
                element={
                    <ProtectedRoute>
                        <GamesHubPage />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/games/quiz/:quizType"
                element={
                    <ProtectedRoute>
                        <QuizPage />
                    </ProtectedRoute>
                }
            />
            <Route
                path="/games/leaderboard"
                element={
                    <ProtectedRoute>
                        <FeatureGate feature="leaderboard"><LeaderboardPage /></FeatureGate>
                    </ProtectedRoute>
                }
            />
            <Route
                path="/games/:gameId"
                element={
                    <ProtectedRoute>
                        <InternalGameRoute />
                    </ProtectedRoute>
                }
            />

            {/* Маршруты для админ-панели ("God Mode" — см. docs/roadmap/product-technical-plan.md, R1 §3) */}
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route
                path="/admin/task/:taskId"
                element={
                    <AdminProtectedRoute>
                        <AdminTaskForm />
                    </AdminProtectedRoute>
                }
            />
            {/* Обратная совместимость со старыми путями */}
            <Route path="/admin/dashboard" element={<Navigate to="/admin/overview" replace />} />
            <Route path="/admin/gamification" element={<Navigate to="/admin/games" replace />} />
            {/* Предпросмотр игры: тот же компонент, что у ученика, без записи прогресса */}
            <Route
                path="/admin/preview/games/:gameId"
                element={
                    <AdminProtectedRoute>
                        <GamePreviewPage><InternalGameRoute /></GamePreviewPage>
                    </AdminProtectedRoute>
                }
            />

            <Route
                path="/admin"
                element={
                    <AdminProtectedRoute>
                        <AdminLayout />
                    </AdminProtectedRoute>
                }
            >
                <Route index element={<Navigate to="overview" replace />} />
                <Route path="overview" element={<OverviewPage />} />
                <Route path="content" element={<ContentZonePanel />} />
                <Route path="ai-queue" element={<Navigate to="/admin/ai/content" replace />} />
                <Route path="games" element={<GamificationPanel />} />
                <Route path="game-scenarios" element={<GameScenariosPanel />} />
                <Route path="students" element={<StudentsPanel />} />
                <Route path="students/:studentId" element={<StudentProfilePanel />} />
                <Route path="groups" element={<GroupsPanel />} />
                <Route path="groups/:groupId" element={<GroupDetailPanel />} />
                <Route path="assignments" element={<AssignmentsPanel />} />
                <Route path="assignments/:assignmentId" element={<AssignmentDetailPanel />} />
                <Route path="catalog" element={<GamesRegistryPanel />} />
                <Route path="maps" element={<MapsPanel />} />
                <Route path="maps/:mapId" element={<MapEditor />} />
                <Route path="accounts" element={<UsersPanel />} />
                <Route path="quality" element={<QualityPanel />} />
                <Route path="games-analytics" element={<GamesAnalyticsPanel />} />
                <Route path="roles" element={<RolesPanel />} />
                <Route path="tariffs" element={<TariffsPanel />} />
                <Route path="topics" element={<TopicsPanel />} />
                <Route path="tutors" element={<TutorsPanel />} />
                <Route path="staff" element={<StaffPanel />} />
                <Route path="audit" element={<AuditLogPanel />} />
                <Route path="ai" element={<AiSection />}>
                    <Route index element={<Navigate to="overview" replace />} />
                    <Route path="overview" element={<AiOverview />} />
                    <Route path="providers" element={<AiProviders />} />
                    <Route path="models" element={<AiModels />} />
                    <Route path="routing" element={<AiRouting />} />
                    <Route path="prompts" element={<AiPrompts />} />
                    <Route path="content" element={<AiQueuePanel />} />
                    <Route path="testing" element={<AiTesting />} />
                    <Route path="usage" element={<AiUsage />} />
                    <Route path="logs" element={<AiLogs />} />
                </Route>
                <Route path="feature-flags" element={<FeatureFlagsPanel />} />
                <Route path="feedback" element={<FeedbackInboxPanel />} />
                <Route path="system" element={<SystemPanel />} />
                <Route path="security" element={<SecurityPanel />} />
            </Route>

            {/* Любой не совпавший путь — дружелюбная 404, а не пустой экран */}
            <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
    );
}

export default AppRoutes;
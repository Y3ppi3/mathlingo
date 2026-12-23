// App.tsx
import { useLocation } from 'react-router-dom';
import AppRoutes from './routes';
import Navbar from './components/layout/Navbar';
import SiteFooter from './components/layout/SiteFooter';

function App() {
    const { pathname } = useLocation();

    // На страницах /admin/* Navbar и футер не нужны —
    // у AdminLogin и AdminLayout есть собственные шапки
    const isAdmin = pathname.startsWith('/admin');

    return (
        <div className="bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 min-h-screen flex flex-col transition-colors">
            {!isAdmin && <Navbar />}
            <main className="flex-grow">
                <AppRoutes />
            </main>
            {!isAdmin && <SiteFooter />}
        </div>
    );
}

export default App;

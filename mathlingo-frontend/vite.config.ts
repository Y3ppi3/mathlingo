import { rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'

/**
 * Сборка Android-клиента (`vite build --mode android`, docs/ANDROID_CLIENT.md):
 * из public/ копируется всё, а в APK не должны попадать устаревшие файлы —
 * public/temp (старые vite.svg/favicon по 330 КБ). Веб-сборку не трогает.
 */
function androidBundleHygiene(): Plugin {
  let outDir = ''
  return {
    name: 'mathlingo-android-bundle-hygiene',
    apply: 'build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir) },
    closeBundle() { rmSync(resolve(outDir, 'temp'), { recursive: true, force: true }) },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'android' ? [androidBundleHygiene()] : [])],
  server: {
    // host: true — vite слушает на всех сетевых интерфейсах (0.0.0.0), а не
    // только на localhost. Это открывает дев-сервер для устройств в локальной
    // сети (телефон/планшет по http://<IP-компа>:5173). Бэкенд (:8000) уже
    // слушает 0.0.0.0 через uvicorn. Адрес API фронт выводит сам из хоста
    // страницы — см. src/config/apiBase.ts.
    host: true,
    port: 5173,
    watch: {
      // Отчёты и артефакты Gradle меняются независимо от веб-интерфейса.
      ignored: ['**/src-tauri/gen/android/**/build/**'],
    },
  },
  // В продакшен-сборке вырезаем отладочный вывод. В исходниках его около
  // сотни вызовов, и часть печатала в консоль браузера чувствительное —
  // CSRF-токен, данные профиля, ответы API. Убираем именно log/debug/trace:
  // console.warn и console.error остаются, на них держится ErrorBoundary и
  // диагностика реальных сбоев.
  esbuild: {
    pure: ['console.log', 'console.debug', 'console.trace'],
  },
  test: {
    environment: 'jsdom',
    clearMocks: true,
    setupFiles: ['./src/test/setup.ts'],
  },
}))

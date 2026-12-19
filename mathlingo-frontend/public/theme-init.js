// Applies the saved theme before the first paint, so the page does not flash.
// A separate file rather than an inline <script>: the Content-Security-Policy
// allows scripts from 'self' only (see mathlingo-backend/app/security.py).
// The .dark class means the DARK theme (standard Tailwind convention).
// Mirrors src/context/themeStorage.ts: the new key "mathlingo.theme" wins; the
// legacy key "theme" had inverted meaning and is read once, flipped.
(function () {
  var root = document.documentElement;
  var theme = null;
  try {
    var saved = localStorage.getItem('mathlingo.theme');
    if (saved === 'light' || saved === 'dark') {
      theme = saved;
    } else {
      var legacy = localStorage.getItem('theme');
      if (legacy === 'light') theme = 'dark';
      else if (legacy === 'dark') theme = 'light';
    }
  } catch (e) { /* storage blocked */ }
  if (!theme) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  if (theme === 'dark') root.classList.add('dark');
  else root.classList.remove('dark');
})();

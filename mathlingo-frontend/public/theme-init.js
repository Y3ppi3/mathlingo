// Applies the saved theme before the first paint, so the page does not flash.
// A separate file rather than an inline <script>: the Content-Security-Policy
// allows scripts from 'self' only (see mathlingo-backend/app/security.py).
// Project convention: the .dark class means the LIGHT theme.
(function () {
  var root = document.documentElement;
  var savedTheme = null;
  try { savedTheme = localStorage.getItem('theme'); } catch (e) { /* storage blocked */ }
  if (savedTheme === 'light') {
    root.classList.add('dark');
  } else if (savedTheme === 'dark') {
    root.classList.remove('dark');
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    root.classList.remove('dark');
  } else {
    root.classList.add('dark');
  }
})();

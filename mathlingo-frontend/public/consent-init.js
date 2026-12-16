// Ранняя загрузка шрифта Nunito для тех, кто уже дал согласие на внешние
// шрифты (до старта React — чтобы не мигал системный шрифт). Без согласия не
// делает ничего: ни одного запроса к Google. Логика и константы совпадают с
// src/features/cookies/{consent,externalFonts}.ts (проверяется тестом).
(function () {
  var CONSENT_STORAGE_KEY = 'mathlingo.cookieConsent';
  var CONSENT_VERSION = 1;
  var FONT_LINK_ID = 'ml-external-font';
  var FONT_STYLESHEET_URL = 'https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800;900&display=swap';
  try {
    var raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return;
    var consent = JSON.parse(raw);
    if (!consent || consent.version !== CONSENT_VERSION || !consent.categories || consent.categories.externalFonts !== true) return;
    if (document.getElementById(FONT_LINK_ID)) return;
    var link = document.createElement('link');
    link.id = FONT_LINK_ID;
    link.rel = 'stylesheet';
    link.href = FONT_STYLESHEET_URL;
    document.head.appendChild(link);
  } catch (e) { /* storage недоступен — шрифт подключит приложение после согласия */ }
})();

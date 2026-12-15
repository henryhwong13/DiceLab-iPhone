(function () {
  'use strict';

  // Resolve the saved appearance before the first paint to avoid a light flash
  // when the chosen theme is dark. app.js owns all later theme changes.
  var preference = 'system';
  try {
    var raw = window.localStorage.getItem('parity-lab.settings.v1');
    if (raw) {
      var saved = JSON.parse(raw);
      if (saved && (saved.theme === 'light' || saved.theme === 'dark' || saved.theme === 'system')) {
        preference = saved.theme;
      }
    }
  } catch (error) {
    // Storage may be unavailable on strict file:// policies; fall back to system.
  }

  var systemDark = false;
  try {
    systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch (error) {
    systemDark = false;
  }

  var resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.setAttribute('data-theme-preference', preference);

  // The web app manifest is fetched only in a real web context. Static file
  // launches (the Windows launcher) do not have a same-origin manifest fetch,
  // so injecting it here keeps that console clean while HTTPS/iOS installs
  // still receive the full PWA metadata.
  try {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      var manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      manifestLink.href = 'manifest.webmanifest';
      document.head.appendChild(manifestLink);
    }
  } catch (error) {
    // A blocked DOM API should never prevent the app from loading.
  }
})();

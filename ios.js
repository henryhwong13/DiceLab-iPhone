(function () {
  'use strict';

  // iPhone / iPad shell. Keeps the original web app intact on desktops and in
  // normal browser tabs, while installed iOS web apps (and ?ios=1 previews)
  // get the native-feeling four-tab layout defined in ios.css.

  const root = document.documentElement;
  const params = new URLSearchParams(window.location.search);
  const userAgent = navigator.userAgent || '';
  const isIosDevice = /iPhone|iPad|iPod/.test(userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = window.navigator.standalone === true ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
  const isCapacitorNative = Boolean(
    window.Capacitor &&
    typeof window.Capacitor.isNativePlatform === 'function' &&
    window.Capacitor.isNativePlatform()
  );
  const iosPreview = params.get('ios') === '1';
  const enableIosShell = iosPreview || isCapacitorNative || (isStandalone && isIosDevice);
  const validTabs = ['simulate', 'history', 'maps', 'analysis'];

  function setupIosShell() {
    root.classList.add('ios-mode');
    const tabbar = document.getElementById('iosTabbar');
    const tabs = Array.from(document.querySelectorAll('#iosTabbar .ios-tab'));
    const homeBtn = document.getElementById('iosHomeBtn');
    const aboutBtn = document.getElementById('iosAboutBtn');
    const settingsBtn = document.getElementById('iosSettingsBtn');

    function setTab(name, options) {
      const tab = validTabs.indexOf(name) !== -1 ? name : 'simulate';
      root.setAttribute('data-ios-tab', tab);
      tabs.forEach(function (button) {
        const active = button.dataset.iosTabTarget === tab;
        button.classList.toggle('is-active', active);
        if (active) {
          button.setAttribute('aria-current', 'page');
        } else {
          button.removeAttribute('aria-current');
        }
      });
      if (!options || options.scroll !== false) {
        window.scrollTo(0, 0);
      }
      // Charts and scroll buttons measure their containers. Let the browser
      // lay out the newly visible tab before asking them to re-measure.
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(function () {
          window.dispatchEvent(new Event('resize'));
        });
      });
    }

    tabs.forEach(function (button) {
      button.addEventListener('click', function () {
        setTab(button.dataset.iosTabTarget);
      });
    });

    if (homeBtn) {
      homeBtn.addEventListener('click', function () {
        setTab('simulate');
      });
    }
    if (aboutBtn) {
      aboutBtn.addEventListener('click', function () {
        const original = document.getElementById('aboutBtn');
        if (original) original.click();
      });
    }
    if (settingsBtn) {
      settingsBtn.addEventListener('click', function () {
        const original = document.getElementById('settingsBtn');
        if (original) original.click();
      });
    }

    setTab('simulate', { scroll: false });
    // Keep the tab bar in sync if another part of the app changes while the
    // shell is alive (for example after an app update or a restored session).
    if (tabbar) {
      tabbar.addEventListener('contextmenu', function (event) {
        event.preventDefault();
      });
    }
  }

  function setupInstallTip() {
    const dismissedKey = 'parity-lab.ios-install-tip-dismissed';
    const isSafari = /Safari/.test(userAgent) &&
      !/CriOS|FxiOS|EdgiOS|OPiOS|MicroMessenger|QQ\/|Weibo|DingTalk/i.test(userAgent);
    if (enableIosShell || !isIosDevice || isStandalone || !isSafari) {
      return;
    }
    try {
      if (window.localStorage.getItem(dismissedKey) === '1') {
        return;
      }
    } catch (error) {
      // A blocked storage API should not hide the useful install instructions.
    }

    const tip = document.createElement('aside');
    tip.className = 'ios-install-tip';
    tip.setAttribute('role', 'note');
    tip.setAttribute('aria-label', '安装到主屏幕');
    tip.innerHTML =
      '<span class="ios-install-tip-icon" aria-hidden="true"></span>' +
      '<div class="ios-install-tip-copy"><strong>把骰子实验室装到主屏幕</strong>' +
      '<span>点 Safari 的分享按钮，再选「添加到主屏幕」，即可像 App 一样全屏离线使用。</span></div>' +
      '<button type="button" class="ios-install-tip-close" aria-label="关闭安装提示">×</button>';
    document.body.appendChild(tip);
    window.requestAnimationFrame(function () {
      tip.classList.add('is-visible');
    });
    tip.querySelector('.ios-install-tip-close').addEventListener('click', function () {
      tip.classList.remove('is-visible');
      try {
        window.localStorage.setItem(dismissedKey, '1');
      } catch (error) {
        // Ignore storage errors; hiding for this session is enough.
      }
      window.setTimeout(function () {
        if (tip.parentNode) tip.parentNode.removeChild(tip);
      }, 250);
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
      return;
    }
    if (isCapacitorNative || window.location.protocol === 'capacitor:') {
      return;
    }
    const host = window.location.hostname;
    const canRegister = window.location.protocol === 'https:' ||
      host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    if (!canRegister) {
      return;
    }
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {
        // The app remains fully usable online if a browser or host blocks SWs.
      });
    });
  }

  if (enableIosShell) {
    setupIosShell();
  }
  setupInstallTip();
  registerServiceWorker();
})();

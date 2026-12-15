(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__xonaWidgetInitialized) return;

  var scriptEl =
    document.currentScript ||
    document.querySelector('script[data-xona-key]');

  if (!scriptEl) return;

  var widgetKey = (scriptEl.getAttribute('data-xona-key') || '').trim();
  if (!widgetKey || !/^[a-zA-Z0-9_-]{5,128}$/.test(widgetKey)) return;

  window.__xonaWidgetInitialized = true;

  var appOrigin = window.location.origin;
  try {
    if (scriptEl.src) {
      appOrigin = new URL(scriptEl.src, window.location.href).origin;
    }
  } catch (_e) {
    // Fallback to current origin
  }

  var appHost = '';
  try {
    appHost = new URL(appOrigin).hostname.toLowerCase();
  } catch (_e2) {
    appHost = '';
  }

  var FIREBASE_PROJECT_ID =
    appHost === 'xonacall.web.app' || appHost === 'xonacall.firebaseapp.com'
      ? 'xonacall'
      : 'xona-call-test';
  var CONFIG_ENDPOINT =
    'https://firestore.googleapis.com/v1/projects/' +
    FIREBASE_PROJECT_ID +
    '/databases/(default)/documents/publicWidgets/' +
    encodeURIComponent(widgetKey);

  var state = {
    color: 'teal',
    position: 'bottom-right',
    welcomeText: '',
    open: false,
  };

  var COLORS = {
    teal: {
      bg: '#0E6B5C',
      fg: '#FAF6F0',
      ring: 'rgba(14, 107, 92, 0.55)',
      shadow: '0 14px 32px -6px rgba(14, 107, 92, 0.72)',
    },
    marigold: {
      bg: '#E9A426',
      fg: '#06231E',
      ring: 'rgba(233, 164, 38, 0.6)',
      shadow: '0 14px 32px -6px rgba(233, 164, 38, 0.72)',
    },
    dark: {
      bg: '#06231E',
      fg: '#E9A426',
      ring: 'rgba(233, 164, 38, 0.48)',
      shadow: '0 14px 32px -6px rgba(6, 35, 30, 0.85)',
    },
  };

  var styleEl = document.createElement('style');
  styleEl.setAttribute('data-xona-widget-style', 'true');
  styleEl.textContent = [
    '.xona-w-root { position: fixed; bottom: 20px; z-index: 999990; display: flex; flex-direction: column; gap: 10px; font-family: "Hind Siliguri", system-ui, -apple-system, sans-serif; box-sizing: border-box; }',
    '.xona-w-root *, .xona-w-root *::before, .xona-w-root *::after { box-sizing: border-box; }',
    '.xona-w-pos-right { right: 20px; align-items: flex-end; }',
    '.xona-w-pos-left { left: 20px; align-items: flex-start; }',
    '.xona-w-tip { max-width: 220px; padding: 8px 14px; border-radius: 16px; background: #06231E; color: #FAF6F0; font-size: 13px; font-weight: 500; line-height: 1.4; border: 1px solid rgba(250, 246, 240, 0.14); box-shadow: 0 12px 28px -8px rgba(6, 35, 30, 0.65); cursor: pointer; }',
    '.xona-w-btn { position: relative; width: 60px; height: 60px; border-radius: 9999px; border: none; padding: 0; margin: 0; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: transform 180ms ease, filter 180ms ease; outline: none; }',
    '.xona-w-btn:hover { transform: scale(1.06); filter: brightness(1.05); }',
    '.xona-w-btn:active { transform: scale(0.96); }',
    '.xona-w-btn:focus-visible { outline: 2px solid #E9A426; outline-offset: 3px; }',
    '.xona-w-pulse { position: absolute; inset: 0; border-radius: 9999px; pointer-events: none; animation: xona-w-pulse-anim 2.6s cubic-bezier(0.2, 0.7, 0.3, 1) infinite; }',
    '@keyframes xona-w-pulse-anim { 0% { transform: scale(0.96); opacity: 0.65; } 100% { transform: scale(1.48); opacity: 0; } }',
    '.xona-w-panel { position: fixed; z-index: 999995; overflow: hidden; background: #06231E; border: 1px solid rgba(250, 246, 240, 0.16); box-shadow: 0 28px 80px -16px rgba(6, 35, 30, 0.85); transition: opacity 200ms ease, transform 200ms ease; }',
    '.xona-w-panel-desktop { bottom: 20px; width: 380px; height: 600px; max-height: calc(100vh - 40px); max-width: calc(100vw - 32px); border-radius: 24px; }',
    '.xona-w-panel-right { right: 20px; }',
    '.xona-w-panel-left { left: 20px; }',
    '.xona-w-iframe { width: 100%; height: 100%; border: 0; display: block; background: #06231E; }',
    '.xona-w-close { position: absolute; top: 14px; right: 14px; z-index: 10; width: 36px; height: 36px; border-radius: 9999px; border: 1px solid rgba(250, 246, 240, 0.22); background: rgba(10, 46, 39, 0.84); color: #FAF6F0; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; transition: border-color 160ms ease, background 160ms ease; }',
    '.xona-w-close:hover { border-color: #E9A426; background: rgba(6, 35, 30, 0.96); }',
    '@media (max-width: 639px) { .xona-w-panel-desktop { inset: 0; right: 0; left: 0; bottom: 0; top: 0; width: 100%; height: 100%; max-width: 100%; max-height: 100%; border-radius: 0; border: 0; } }',
    '@media (prefers-reduced-motion: reduce) { .xona-w-pulse { animation: none; } }',
  ].join('\n');

  var root = document.createElement('div');
  root.className = 'xona-w-root xona-w-pos-right';

  var tipEl = document.createElement('button');
  tipEl.type = 'button';
  tipEl.className = 'xona-w-tip';
  tipEl.style.display = 'none';

  var btnEl = document.createElement('button');
  btnEl.type = 'button';
  btnEl.className = 'xona-w-btn';
  btnEl.setAttribute('aria-label', 'AI কল শুরু করুন');

  var pulseEl = document.createElement('span');
  pulseEl.className = 'xona-w-pulse';
  pulseEl.setAttribute('aria-hidden', 'true');

  var phoneSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  phoneSvg.setAttribute('width', '26');
  phoneSvg.setAttribute('height', '26');
  phoneSvg.setAttribute('viewBox', '0 0 24 24');
  phoneSvg.setAttribute('fill', 'none');
  phoneSvg.setAttribute('stroke', 'currentColor');
  phoneSvg.setAttribute('stroke-width', '2');
  phoneSvg.setAttribute('stroke-linecap', 'round');
  phoneSvg.setAttribute('stroke-linejoin', 'round');
  phoneSvg.style.position = 'relative';
  phoneSvg.style.zIndex = '1';

  var phonePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  phonePath.setAttribute(
    'd',
    'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z'
  );
  phoneSvg.appendChild(phonePath);
  btnEl.appendChild(pulseEl);
  btnEl.appendChild(phoneSvg);

  root.appendChild(tipEl);
  root.appendChild(btnEl);

  var panelEl = null;

  function applyThemeAndPosition() {
    var palette = COLORS[state.color] || COLORS.teal;
    btnEl.style.backgroundColor = palette.bg;
    btnEl.style.color = palette.fg;
    btnEl.style.boxShadow = palette.shadow;
    btnEl.style.border =
      state.color === 'dark' ? '1px solid rgba(233, 164, 38, 0.55)' : 'none';
    pulseEl.style.border = '2px solid ' + palette.ring;

    root.className =
      'xona-w-root ' +
      (state.position === 'bottom-left' ? 'xona-w-pos-left' : 'xona-w-pos-right');

    if (state.welcomeText) {
      tipEl.textContent = state.welcomeText;
      tipEl.style.display = 'block';
    } else {
      tipEl.style.display = 'none';
    }
  }

  function closePanel() {
    if (!state.open) return;
    state.open = false;
    if (panelEl && panelEl.parentNode) {
      panelEl.parentNode.removeChild(panelEl);
    }
    panelEl = null;
    root.style.display = 'flex';
  }

  function openPanel() {
    if (state.open) return;
    state.open = true;
    root.style.display = 'none';

    panelEl = document.createElement('div');
    panelEl.className =
      'xona-w-panel xona-w-panel-desktop ' +
      (state.position === 'bottom-left'
        ? 'xona-w-panel-left'
        : 'xona-w-panel-right');

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'xona-w-close';
    closeBtn.setAttribute('aria-label', 'কল উইজেট বন্ধ করুন');

    var closeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    closeSvg.setAttribute('width', '18');
    closeSvg.setAttribute('height', '18');
    closeSvg.setAttribute('viewBox', '0 0 24 24');
    closeSvg.setAttribute('fill', 'none');
    closeSvg.setAttribute('stroke', 'currentColor');
    closeSvg.setAttribute('stroke-width', '2.2');
    closeSvg.setAttribute('stroke-linecap', 'round');
    closeSvg.setAttribute('stroke-linejoin', 'round');

    var l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l1.setAttribute('x1', '18');
    l1.setAttribute('y1', '6');
    l1.setAttribute('x2', '6');
    l1.setAttribute('y2', '18');
    var l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l2.setAttribute('x1', '6');
    l2.setAttribute('y1', '6');
    l2.setAttribute('x2', '18');
    l2.setAttribute('y2', '18');
    closeSvg.appendChild(l1);
    closeSvg.appendChild(l2);
    closeBtn.appendChild(closeSvg);
    closeBtn.addEventListener('click', closePanel);

    var iframe = document.createElement('iframe');
    iframe.className = 'xona-w-iframe';
    iframe.src = appOrigin + '/widget?key=' + encodeURIComponent(widgetKey);
    iframe.allow = 'microphone; autoplay';
    iframe.title = 'Xona AI Call Widget';

    panelEl.appendChild(closeBtn);
    panelEl.appendChild(iframe);
    document.body.appendChild(panelEl);
  }

  btnEl.addEventListener('click', openPanel);
  tipEl.addEventListener('click', openPanel);

  window.addEventListener('message', function (evt) {
    if (evt.origin !== appOrigin) return;
    if (evt.data && evt.data.type === 'xona:close') {
      closePanel();
    }
  });

  function mount() {
    if (!document.head.querySelector('style[data-xona-widget-style]')) {
      document.head.appendChild(styleEl);
    }
    applyThemeAndPosition();
    document.body.appendChild(root);

    // Fetch public widget appearance config (falls back to teal / bottom-right on error)
    if (typeof window.fetch === 'function') {
      window
        .fetch(CONFIG_ENDPOINT, { method: 'GET' })
        .then(function (res) {
          if (!res.ok) return null;
          return res.json();
        })
        .then(function (doc) {
          if (!doc || !doc.fields) return;
          var f = doc.fields;
          var color = f.color && f.color.stringValue;
          var position = f.position && f.position.stringValue;
          var welcome = f.welcomeText && f.welcomeText.stringValue;

          if (color === 'teal' || color === 'marigold' || color === 'dark') {
            state.color = color;
          }
          if (position === 'bottom-left' || position === 'bottom-right') {
            state.position = position;
          }
          if (typeof welcome === 'string' && welcome.trim()) {
            state.welcomeText = welcome.trim().slice(0, 160);
          }
          applyThemeAndPosition();
        })
        .catch(function () {
          // Keep teal / bottom-right fallback silently
        });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();

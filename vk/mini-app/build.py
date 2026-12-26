#!/usr/bin/env python3
"""Build an isolated, preview-only VK Mini App from the canonical public world.
Usage: python3 build.py index.html vk/mini-app/index.html
The catalog/media remain in the existing public bucket. No identity or payment API.
"""
from pathlib import Path
import sys

BRIDGE = '''<meta name="referrer" content="no-referrer">
<base href="../../">
<script>
// VK launch parameters identify the context only; never trust them as authentication.
(function () {
  const isVK = new URLSearchParams(location.search).has('vk_app_id');
  document.documentElement.dataset.vkBridge = isVK ? 'loading' : 'standalone';
  if (!isVK) return;
  const script = document.createElement('script');
  script.src = 'https://unpkg.com/@vkontakte/vk-bridge@2.15.0/dist/browser.min.js';
  script.referrerPolicy = 'no-referrer';
  script.onload = () => {
    if (!window.vkBridge) { document.documentElement.dataset.vkBridge = 'unavailable'; return; }
    window.vkBridge.send('VKWebAppInit').then(() => {
      document.documentElement.dataset.vkBridge = 'ready';
    }).catch(() => { document.documentElement.dataset.vkBridge = 'unavailable'; });
    setTimeout(() => { if (document.documentElement.dataset.vkBridge === 'loading') document.documentElement.dataset.vkBridge = 'unavailable'; }, 6000);
  };
  script.onerror = () => { document.documentElement.dataset.vkBridge = 'unavailable'; };
  document.head.appendChild(script);
})();
</script>'''
STYLE = '''<style id="vk-preview-style">
/* Убираем действующие внешние кабинеты и входы к оплате только в тесте VK. */
.kingdom-account,#kingdomMenuAccount,#kingdomMenuLinks a:not(#kingdomMenuQuick),.price-account,#menAccount,#toSubs,#subBuy{display:none!important}
#buy:disabled{background:#6b5446;color:#f6dcb0;cursor:default;opacity:.85}
#menMenuOpen{min-height:44px}
#vkPreviewNote{color:#efd9ad;font-size:14px;line-height:1.45;margin:8px 0 0;text-align:center}
</style>'''
ADAPTER = '''
// VK preview adapter (in the engine block to access internal navigation).
(() => {
  // Prevent navigation outside the test surface. No purchase or account credentials.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (link.id === 'kingdomMenuQuick') {
      menMenuDialog.close();
      scC = null;
      showPlanet();
      const search = document.querySelector('#kq');
      search.scrollIntoView({block:'center',behavior:'smooth'});
      search.focus({preventScroll:true});
    } else {
      toast('В тестовой версии доступны карта и бесплатные отрывки.');
    }
  }, true);
  document.querySelector('#vkBackToDoors').addEventListener('click', () => {
    menMenuDialog.close();
    again();
  });
  // The SDK is initialized above; native authentication is deliberately not enabled.
})();
'''

def build(source):
    def one(before, after):
        nonlocal source
        if source.count(before) != 1:
            raise ValueError('Unexpected upstream structure: ' + before[:90])
        source = source.replace(before, after, 1)
    one('<title>Сказки-медитации</title>', '<title>ЗаМарочье — мини-приложение</title>')
    one('<script src="https://telegram.org/js/telegram-web-app.js"></script>', BRIDGE)
    one('</head>', STYLE + '\n</head>')
    one('<button type="button" id="kingdomMenuMap">Карта королевства</button>', '<button type="button" id="kingdomMenuMap">Карта королевства</button>\n<button type="button" id="vkBackToDoors">К выбору мира</button>')
    one('const tg=window.Telegram&&window.Telegram.WebApp;', 'const tg=null;')
    one('function goSite(q){const u=SITE+(q?"?"+q:"");try{tg.openLink(u)}catch(_){location.href=u}}', 'function goSite(){toast("Оплата пока недоступна")}')
    one('const embeddedWorld=window.parent!==window&&new URLSearchParams(location.search).get("layout")==="top-menu"\n  ?(new URLSearchParams(location.search).get("kingdom")==="men"?"men":"women"):null;', 'const embeddedWorld=null; // separate pilot, both worlds stay within this app')
    one('<button class="buy" id="buy">Купить эту сказку · 299 ₽</button>', '<button class="buy" id="buy" disabled>Покупка пока недоступна</button>')
    one('\n}\n</script>\n</body>', ADAPTER+'\n}\n</script>\n</body>')
    # No account registration or purchase links active, no additional media files.
    assert 'VKWebAppInit' in source and 'id="buy" disabled' in source
    return source

if __name__ == '__main__':
    src, out = map(Path, sys.argv[1:3])
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build(src.read_text(encoding='utf-8')), encoding='utf-8')
    print(f'Built {out} ({out.stat().st_size} bytes)')

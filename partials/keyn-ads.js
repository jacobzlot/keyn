/**
 * Keyn ads – keyn-ads.js (after keyn-account.js). Fills <div data-ad="home|stock|screener|community">.
 *
 * A slot stays collapsed (display:none, no reserved space) unless AdSense is configured
 * (/api/config ads.live) and the visitor is not on Keyn Unlocked. Slots reserve their height only once an ad
 * is going in, so pages never show an empty box. The AdSense script loads once, after the page is idle.
 */
(function () {
  'use strict';
  const A = () => window.KEYNAccount;
  let loaded = null;
  function loadScript(client) {
    if (!loaded) {
      // Global Privacy Control: ask Google for non-personalized ads only (Privacy Policy, Ads)
      if (navigator.globalPrivacyControl) (window.adsbygoogle = window.adsbygoogle || []).requestNonPersonalizedAds = 1;
      loaded = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.async = true; s.crossOrigin = 'anonymous';
        s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(client);
        s.onload = res; s.onerror = rej;
        document.head.appendChild(s);
      });
    }
    return loaded;
  }
  async function hasPro() {
    const acc = A();
    if (!acc || !acc.hasSession()) return false;
    const me = await acc.me().catch(() => null);
    return !!(me && me.plan && me.plan !== 'free');
  }
  function fill(el, cfg) {
    const unit = cfg.slots && cfg.slots[el.dataset.ad];
    if (!unit && !cfg.auto) return false;
    el.classList.add('k-ad-on');
    el.innerHTML = '<span class="k-ad-tag">Ad</span><ins class="adsbygoogle" style="display:block"></ins>';
    const ins = el.querySelector('ins');
    ins.setAttribute('data-ad-client', cfg.client);
    if (unit) ins.setAttribute('data-ad-slot', unit);
    ins.setAttribute('data-ad-format', el.dataset.adFormat || 'auto');
    ins.setAttribute('data-full-width-responsive', 'true');
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* blocked */ }
    return true;
  }
  async function start() {
    const slots = [...document.querySelectorAll('[data-ad]')];
    if (!slots.length || !A()) return;
    const c = await A().config();
    const cfg = c && c.ads;
    if (!cfg || !cfg.live || await hasPro()) return;
    const used = slots.filter(el => fill(el, cfg));
    if (!used.length) return;
    const go = () => loadScript(cfg.client).catch(() => used.forEach(el => el.classList.remove('k-ad-on')));
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 3000 }); else setTimeout(go, 1500);
  }
  const css = document.createElement('style');
  css.textContent = '[data-ad]{display:none}[data-ad].k-ad-on{display:block;position:relative;min-height:100px;overflow:hidden}' +
    '.k-ad-tag{position:absolute;top:6px;right:8px;z-index:1;font:600 10px/1 Inter,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#98a2b3}' +
    '.k-ad-slot.k-ad-on{margin:24px 0;border-radius:14px;background:#f8f9fb}' +
    '[data-ad].k-ad-on:has(ins.adsbygoogle[data-ad-status="unfilled"]){display:none}';
  document.head.appendChild(css);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

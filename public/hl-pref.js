// Rules highlighting off? Set before paint, and again after each page swap (the swap resets <html>).
// A plain file loaded from <head> (Layout.astro) rather than an inline script: the site's
// Content-Security-Policy allows scripts from this site only, never inline ones.
(function () {
  var apply = function () { try { if (localStorage.getItem('codex-hl') === 'off') document.documentElement.dataset.hl = 'off'; } catch (e) {} };
  apply();
  if (!window.__hlInit) { window.__hlInit = true; document.addEventListener('astro:after-swap', apply); }
})();

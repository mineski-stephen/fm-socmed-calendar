/*
  Boot guard - deliberately a CLASSIC script, not a module.

  Browsers refuse to load ES modules over file://, so js/main.js would never
  run and the page would sit blank forever. This runs regardless, explains what
  went wrong, and also acts as a watchdog if the modules fail for any other
  reason (a missing file, a bad deploy, a blocked script).

  It lives in its own file because the page's Content-Security-Policy allows
  no inline script at all.
*/
(function () {
  var served = location.protocol === 'http:' || location.protocol === 'https:';

  function panel(html) {
    document.documentElement.setAttribute('data-boot-error', '1');
    var d = document.createElement('div');
    d.className = 'bootmsg';
    d.innerHTML = html;
    document.body.appendChild(d);
  }

  if (!served) {
    panel(
      '<h2>This page needs to be served over HTTP</h2>' +
      '<p>It is open as <code>' + location.protocol + '</code> rather than from a web ' +
      'server. The browser blocks ES modules in that mode, and Lark can’t send you ' +
      'back to a page that has no web address after you log in.</p>' +
      '<p>From this folder, run:</p><pre>python tools/serve.py</pre>' +
      '<p>then open <a href="http://127.0.0.1:9128/">http://127.0.0.1:9128/</a>.</p>');
    return;
  }

  // Watchdog: if boot() never runs, say so instead of showing "Loading..." forever.
  window.setTimeout(function () {
    if (window.__fmcalBooted) return;
    panel(
      '<h2>The page did not finish loading</h2>' +
      '<p>The scripts under <code>js/</code> did not start. That usually means a file ' +
      'is missing or was not uploaded - open the browser console to see which one.</p>' +
      '<p>If you just edited the files, force a reload with ' +
      '<code>Ctrl</code>+<code>Shift</code>+<code>R</code> to clear the cached copy.</p>');
  }, 8000);
})();

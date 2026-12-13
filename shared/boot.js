// Classic script for <head>: applies the cached appearance before the first
// paint, so a page does not show the default theme for a moment.
// <html data-game="..."> picks the scope; no attribute means global.
// shared/settings.js writes the cache and applies the live values later.
(function () {
    try {
        const all = JSON.parse(localStorage.getItem("piano-games-css-v1"));
        const root = document.documentElement;
        const vars = all && all[root.dataset.game || "global"];
        if (!vars) return;
        for (const k of Object.keys(vars)) root.style.setProperty(k, vars[k]);
    } catch (e) {
        // No cache or a broken one: the defaults of common.css stay.
    }
})();

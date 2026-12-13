// Translations, gettext style: the English text is the key. STRINGS in
// strings.js maps it per language; a text with no entry stays English.
//
// Page texts: localize() translates every element whose content is one text
// node, and the title and aria-label attributes, once at load. Code texts:
// t("English text").
//
// Context: one English text with two translations, e.g. "both" = "oba" or
// "obie". An element inside [data-tc="hands"] looks up "hands|both" first,
// then "both". In code: t("both", "hands").
//
// A change of the language setting reloads the page, so nothing has to
// translate itself again.

import * as settings from "./settings.js";
import { STRINGS } from "./strings.js";

// Layouts that depend on text width check again on this event.
export const RELAYOUT_EVENT = "piano-games-relayout";

const lang = () => settings.effective(null).language;

function lookup(text, ctx) {
    const dict = STRINGS[lang()];
    if (!dict) return null;
    return (ctx && dict[ctx + "|" + text]) || dict[text] || null;
}

export function t(text, ctx) {
    return lookup(text, ctx) ?? text;
}

function translateText(el) {
    const node = el.firstChild;
    if (!node || node !== el.lastChild || node.nodeType !== Node.TEXT_NODE) return;
    const key = node.data.trim();
    const done = key && lookup(key, el.closest("[data-tc]")?.dataset.tc);
    if (done) node.data = node.data.replace(key, done);
}

function translateAttr(el, name) {
    const done = lookup(el.getAttribute(name), el.closest("[data-tc]")?.dataset.tc);
    if (done) el.setAttribute(name, done);
}

// Call once per page, after the page builds its static content.
export function localize() {
    const loaded = lang();
    if (loaded !== "en") {
        for (const el of document.querySelectorAll("*")) translateText(el);
        for (const el of document.querySelectorAll("[title]")) translateAttr(el, "title");
        for (const el of document.querySelectorAll("[aria-label]")) translateAttr(el, "aria-label");
        document.documentElement.lang = loaded;
        window.dispatchEvent(new Event(RELAYOUT_EVENT));
    }
    settings.onChange(() => {
        if (lang() !== loaded) location.reload();
    });
}

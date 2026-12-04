// Interface translations. Strings are written in English in the code and
// wrapped in t(); a catalog maps that English text to the translation, and
// anything missing stays in English. Only our own interface text is
// translated: what the server sends (MOTD, errors) is shown as sent.
//
//   t("Connect")                         → "Ligar"
//   t("{n} users", { n: 3 })             → "3 utilizadores"
//
// Adding a language: a catalog file in lib/i18n/, an entry in LANGUAGES.
import ptPT from "./i18n/pt-PT.js";

export const LANGUAGES = [
	{ code: "en-US", label: "English", catalog: null },
	{ code: "pt-PT", label: "Português", catalog: ptPT },
];

const STORE_KEY = "ptirc_language";

let current = LANGUAGES[0];

function find(code) {
	if (typeof code !== "string" || !code) {
		return null;
	}
	code = code.toLowerCase();
	return LANGUAGES.find((l) => l.code.toLowerCase() === code)
		// "pt", "pt-BR"… get the closest we have (pt-PT)
		|| LANGUAGES.find((l) => l.code.toLowerCase().split("-")[0] === code.split("-")[0])
		|| null;
}

function stored() {
	try {
		return localStorage.getItem(STORE_KEY);
	} catch {
		return null;
	}
}

// Picks the language once, at startup: the user's own choice, then
// config.json "language", then the browser's languages, then English.
export function initLanguage(configured) {
	let browser = (navigator.languages && navigator.languages.length > 0) ? navigator.languages : [navigator.language];
	let candidates = [stored(), configured, ...browser];
	for (let c of candidates) {
		let lang = find(c);
		if (lang) {
			current = lang;
			break;
		}
	}
	document.documentElement.lang = current.code;
}

export function getLanguage() {
	return current.code;
}

// The user's choice. Strings are read as components render, and many of
// them never re-render (message lines), so the page reloads to apply it.
export function setLanguage(code) {
	let lang = find(code);
	if (!lang || lang === current) {
		return false;
	}
	try {
		localStorage.setItem(STORE_KEY, lang.code);
	} catch {
		// private mode: still switch for this page
	}
	return true;
}

export function t(text, vars) {
	let out = (current.catalog && current.catalog[text]) || text;
	if (vars) {
		out = out.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
	}
	return out;
}

// "1 user" / "3 users": pass both English forms; catalogs translate each.
export function tn(n, one, other, vars) {
	return t(n === 1 ? one : other, { n, ...vars });
}

// config.json text that may be a plain string or per language
// ({ "en-US": "...", "pt-PT": "..." }).
export function tc(value) {
	if (value && typeof value === "object") {
		let key = Object.keys(value).find((k) => find(k) === current) || Object.keys(value)[0];
		return value[key];
	}
	return typeof value === "string" ? t(value) : value;
}

// Like t(), for sentences with markup inside: {name} placeholders become
// the given elements, so word order can change between languages.
//   tx("I agree to {links}", { links: html`<a…>…</a>` })  → [ "Aceito ", <a…> ]
export function tx(text, parts) {
	let out = [];
	let s = t(text);
	let re = /\{(\w+)\}/g;
	let last = 0, m;
	while ((m = re.exec(s))) {
		if (m.index > last) {
			out.push(s.slice(last, m.index));
		}
		out.push(m[1] in parts ? parts[m[1]] : m[0]);
		last = re.lastIndex;
	}
	if (last < s.length) {
		out.push(s.slice(last));
	}
	return out;
}

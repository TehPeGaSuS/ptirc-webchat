import { html } from "./index.js";
import linkify from "./linkify.js";
import { parse as parseIRCFormatting } from "./ansi.js";
import { nickColorIndex } from "../components/avatar.js";

// Message text formatting:
// - mIRC formatting: bold, italic, underline, strikethrough, monospace,
//   reverse and colours (\x03 and \x04 hex), rendered as styled spans;
// - IRCCloud-style `inline code`, ```code``` and a "> " quote prefix.
//
// Everything is always rendered; the display settings turn each kind off
// with CSS alone (see style.css), so switching needs no re-render. Markers
// (backticks, "> ") stay in the DOM in .fmt-marker spans for that reason.
const CODE_RE = /```([^`]+?)```|`([^`]+)`/g;

// Characters that can appear in a nick: a mention must not be glued to
// more of them on either side ("rui" must not match inside "ruins").
const NICK_CHARS = "A-Za-z0-9\\[\\]\\\\`_^{|}\\-";

// One regexp per channel member list, rebuilt when the list changes.
const mentionRegExps = new WeakMap();

// Returns { re, byLower } for a member map, or null: byLower maps a
// lowercased nick back to the member's real nick, so "TESTER" gets the
// same colour as "tester".
function mentionMatcher(members) {
	if (!members || members.size === 0) {
		return null;
	}
	let matcher = mentionRegExps.get(members);
	if (matcher === undefined) {
		let nicks = Array.from(members.keys()).sort((a, b) => b.length - a.length);
		let byLower = new Map(nicks.map((nick) => [nick.toLowerCase(), nick]));
		let escaped = nicks.map((nick) => nick.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&"));
		let re = new RegExp(`(?<![${NICK_CHARS}])(${escaped.join("|")})(?![${NICK_CHARS}])`, "gi");
		matcher = { re, byLower };
		mentionRegExps.set(members, matcher);
	}
	return matcher;
}

// Wraps channel members' nicks in the text with their nick colour.
function colorMentions(text, members) {
	let matcher = mentionMatcher(members);
	if (!matcher) {
		return [text];
	}
	let out = [];
	let last = 0;
	for (let match of text.matchAll(matcher.re)) {
		if (match.index > last) {
			out.push(text.slice(last, match.index));
		}
		let nick = matcher.byLower.get(match[0].toLowerCase()) || match[0];
		out.push({ mention: match[0], nick });
		last = match.index + match[0].length;
	}
	if (last < text.length) {
		out.push(text.slice(last));
	}
	return out;
}

// Links first, then mentions only in the plain text between links: a nick
// inside a URL (e.g. /uploads/tester/...) must not break the link.
function linkifyWithMentions(text, onChannelClick, members) {
	let children = linkify(text, onChannelClick);
	if (!Array.isArray(children)) {
		children = [children];
	}
	return children.map((child) => {
		if (typeof child !== "string") {
			return child;
		}
		return colorMentions(child, members).map((part) => {
			if (typeof part === "string") {
				return part;
			}
			return html`<span class="mention nick-${nickColorIndex(part.nick)}">${part.mention}</span>`;
		});
	});
}

function formatCode(text, onChannelClick, members) {
	let children = [];
	let last = 0;
	for (let match of text.matchAll(CODE_RE)) {
		if (match.index > last) {
			children.push(linkifyWithMentions(text.slice(last, match.index), onChannelClick, members));
		}
		let ticks = match[1] !== undefined ? "```" : "`";
		let code = match[1] !== undefined ? match[1] : match[2];
		children.push(html`<code class="fmt-code"><span class="fmt-marker">${ticks}</span>${code}<span class="fmt-marker">${ticks}</span></code>`);
		last = match.index + match[0].length;
	}
	if (last < text.length) {
		children.push(linkifyWithMentions(text.slice(last), onChannelClick, members));
	}
	return children;
}

function renderRun(run, onChannelClick, members) {
	let classes = [];
	for (let name of ["bold", "italic", "underline", "strike", "mono"]) {
		if (run[name]) {
			classes.push("irc-" + name);
		}
	}
	let fg = run.fg, bg = run.bg;
	if (run.reverse) {
		classes.push("irc-reverse");
		[fg, bg] = [bg || "var(--main-background)", fg || "var(--main-color)"];
	}
	let style = "";
	if (fg) {
		style += "--irc-fg:" + fg + ";";
		classes.push("irc-fg");
	}
	if (bg) {
		style += "--irc-bg:" + bg + ";";
		classes.push("irc-bg");
	}
	let content = formatCode(run.text, onChannelClick, members);
	if (classes.length === 0) {
		return content;
	}
	return html`<span class=${classes.join(" ")} style=${style}>${content}</span>`;
}

// members: the channel's member map, for colourised mentions (optional).
export default function formatMessage(text, onChannelClick, members) {
	let runs = parseIRCFormatting(text);
	let quoteMarker = null;
	if (runs.length > 0 && /^>\s/.test(runs[0].text)) {
		quoteMarker = runs[0].text.slice(0, 2);
		runs[0] = { ...runs[0], text: runs[0].text.slice(2) };
	}
	let children = runs.map((run) => renderRun(run, onChannelClick, members));
	if (quoteMarker) {
		return html`<span class="fmt-quote"><span class="fmt-marker">${quoteMarker}</span>${children}</span>`;
	}
	return children;
}

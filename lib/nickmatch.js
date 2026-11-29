// Nick matching for completion and suggestions, like WeeChat's
// weechat.completion.nick_ignore_chars: the characters below are ignored
// when comparing, so "rui" finds "_rui_", "[rui]" and "rui|away". The
// default set is every special character UnrealIRCd allows in a nick.
export const DEFAULT_IGNORE_CHARS = "[\\]^_-{|}`";

function normalize(s, ignoreChars) {
	let out = "";
	for (let ch of s.toLowerCase()) {
		if (!ignoreChars.includes(ch)) {
			out += ch;
		}
	}
	return out;
}

// Returns the nicks matching the typed prefix: plain prefix matches first,
// then matches found by ignoring the special characters, each group
// sorted alphabetically.
export default function matchNicks(nicks, query, ignoreChars = DEFAULT_IGNORE_CHARS) {
	let q = query.toLowerCase();
	let nq = normalize(query, ignoreChars);
	let direct = [], loose = [];
	for (let nick of nicks) {
		let lower = nick.toLowerCase();
		if (lower.startsWith(q)) {
			direct.push(nick);
		} else if (nq && normalize(nick, ignoreChars).startsWith(nq)) {
			loose.push(nick);
		}
	}
	let byName = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase());
	return [...direct.sort(byName), ...loose.sort(byName)];
}

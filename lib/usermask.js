// Ban masks (KiwiIRC default_ban_mask style) and client-side ignore masks.

export const DEFAULT_BAN_MASK = "*!%i@%h";

// Fill a ban mask template: %n nick, %i ident/username, %h hostname,
// %a account (falls back to "*" when not logged in).
export function formatBanMask(template, user) {
	return (template || DEFAULT_BAN_MASK).replace(/%([a-z%])/g, (m, c) => {
		switch (c) {
		case "n": return user.nick || "*";
		case "i": return user.username || "*";
		case "h": return user.hostname || "*";
		case "a": return user.account || "*";
		case "%": return "%";
		default: return m;
		}
	});
}

// "nick" -> "nick!*@*", "user@host" -> "*!user@host", full masks unchanged.
export function normalizeIgnoreMask(mask) {
	mask = mask.trim();
	if (!mask.includes("!") && !mask.includes("@")) {
		return mask + "!*@*";
	}
	if (!mask.includes("!")) {
		return "*!" + mask;
	}
	if (!mask.includes("@")) {
		return mask + "@*";
	}
	return mask;
}

function globToRegExp(glob) {
	let re = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
	return new RegExp("^" + re + "$", "i");
}

export function matchesMask(mask, prefix) {
	let full = `${prefix.name || "*"}!${prefix.user || "*"}@${prefix.host || "*"}`;
	return globToRegExp(normalizeIgnoreMask(mask)).test(full);
}

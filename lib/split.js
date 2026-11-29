// Splits outgoing message text so that every line fits the server's line
// length, like WeeChat and HexChat do. soju relays PRIVMSGs as-is, so the
// client has to do this itself.
//
// - Lines are split on "\n" first (empty lines are dropped).
// - Each line is cut by UTF-8 *bytes* (IRC limits are in bytes), at the
//   last whitespace when possible, never inside a character.
// - mIRC formatting (bold, colours...) active at a cut is re-opened at the
//   start of the next piece, so a long coloured message stays coloured.

const encoder = new TextEncoder();

function byteLength(s) {
	return encoder.encode(s).length;
}

// Formatting state after `text`, as the codes needed to re-open it.
function carriedFormatting(text) {
	let toggles = { "\x02": false, "\x1D": false, "\x1F": false, "\x1E": false, "\x11": false, "\x16": false };
	let color = "";
	for (let i = 0; i < text.length; i++) {
		let ch = text[i];
		if (ch in toggles) {
			toggles[ch] = !toggles[ch];
		} else if (ch === "\x0F") {
			for (let k in toggles) {
				toggles[k] = false;
			}
			color = "";
		} else if (ch === "\x03") {
			let m = text.slice(i + 1).match(/^(\d{1,2})(?:,(\d{1,2}))?/);
			// Always two digits, so carried text starting with a digit can't
			// be misread as part of the colour number.
			color = m ? "\x03" + m[1].padStart(2, "0") + (m[2] ? "," + m[2].padStart(2, "0") : "") : "";
			i += m ? m[0].length : 0;
		} else if (ch === "\x04") {
			let m = text.slice(i + 1).match(/^([0-9a-fA-F]{6})(,[0-9a-fA-F]{6})?/);
			color = m ? "\x04" + m[0] : "";
			i += m ? m[0].length : 0;
		}
	}
	let out = "";
	for (let k in toggles) {
		if (toggles[k]) {
			out += k;
		}
	}
	return out + color;
}

function splitLine(line, maxBytes) {
	let pieces = [];
	let prefix = "";
	while (byteLength(prefix + line) > maxBytes) {
		// Longest run of whole code points that fits.
		let budget = maxBytes - byteLength(prefix);
		let end = 0;
		let used = 0;
		for (let ch of line) {
			let n = byteLength(ch);
			if (used + n > budget) {
				break;
			}
			used += n;
			end += ch.length;
		}
		if (end === 0) {
			break; // can't make progress (absurdly small limit)
		}
		// Prefer cutting at the last whitespace, if it's not too far back.
		let cut = end;
		let space = line.lastIndexOf(" ", end);
		if (space > end / 2) {
			cut = space;
		}
		let piece = line.slice(0, cut);
		pieces.push(prefix + piece);
		prefix = carriedFormatting(prefix + piece);
		line = line.slice(cut).replace(/^ /, "");
	}
	if (line) {
		pieces.push(prefix + line);
	}
	return pieces;
}

export default function splitMessage(text, maxBytes) {
	let out = [];
	for (let line of text.split(/\r?\n/)) {
		if (!line.trim()) {
			continue;
		}
		if (!maxBytes || maxBytes <= 0) {
			out.push(line);
		} else {
			out.push(...splitLine(line, maxBytes));
		}
	}
	return out;
}

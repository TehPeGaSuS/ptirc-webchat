// See https://modern.ircdocs.horse/formatting.html

const BOLD = "\x02";
const ITALIC = "\x1D";
const UNDERLINE = "\x1F";
const STRIKETHROUGH = "\x1E";
const MONOSPACE = "\x11";
const COLOR = "\x03";
const COLOR_HEX = "\x04";
const REVERSE_COLOR = "\x16";
const RESET = "\x0F";

const HEX_COLOR_LENGTH = 6;

function isDigit(ch) {
	return ch >= "0" && ch <= "9";
}

function isHexColor(text) {
	if (text.length < HEX_COLOR_LENGTH) {
		return false;
	}
	for (let i = 0; i < HEX_COLOR_LENGTH; i++) {
		let ch = text[i].toUpperCase();
		let ok = (ch >= "0" && ch <= "9") || (ch >= "A" && ch <= "F");
		if (!ok) {
			return false;
		}
	}
	return true;
}

export function strip(text) {
	let out = "";
	for (let i = 0; i < text.length; i++) {
		let ch = text[i];
		switch (ch) {
		case BOLD:
		case ITALIC:
		case UNDERLINE:
		case STRIKETHROUGH:
		case MONOSPACE:
		case REVERSE_COLOR:
		case RESET:
			break; // skip
		case COLOR:
			if (!isDigit(text[i + 1])) {
				break;
			}
			i++;
			if (isDigit(text[i + 1])) {
				i++;
			}
			if (text[i + 1] === "," && isDigit(text[i + 2])) {
				i += 2;
				if (isDigit(text[i + 1])) {
					i++;
				}
			}
			break;
		case COLOR_HEX:
			if (!isHexColor(text.slice(i + 1))) {
				break;
			}
			i += HEX_COLOR_LENGTH;
			if (text[i + 1] === "," && isHexColor(text.slice(i + 2))) {
				i += 1 + HEX_COLOR_LENGTH;
			}
			break;
		default:
			out += ch;
		}
	}
	return out;
}

// The 99 mIRC colours, from https://modern.ircdocs.horse/formatting.html
export const COLORS = [
	"#ffffff", "#000000", "#00007f", "#009300", "#ff0000", "#7f0000", "#9c009c", "#fc7f00",
	"#ffff00", "#00fc00", "#009393", "#00ffff", "#0000fc", "#ff00ff", "#7f7f7f", "#d2d2d2",
	"#470000", "#472100", "#474700", "#324700", "#004700", "#00472c", "#004747", "#002747", "#000047", "#2e0047", "#470047", "#47002a",
	"#740000", "#743a00", "#747400", "#517400", "#007400", "#007449", "#007474", "#004074", "#000074", "#4b0074", "#740074", "#740045",
	"#b50000", "#b56300", "#b5b500", "#7db500", "#00b500", "#00b571", "#00b5b5", "#0063b5", "#0000b5", "#7500b5", "#b500b5", "#b5006b",
	"#ff0000", "#ff8c00", "#ffff00", "#b2ff00", "#00ff00", "#00ffa0", "#00ffff", "#008cff", "#0000ff", "#a500ff", "#ff00ff", "#ff0098",
	"#ff5959", "#ffb459", "#ffff71", "#cfff60", "#6fff6f", "#65ffc9", "#6dffff", "#59b4ff", "#5959ff", "#c459ff", "#ff66ff", "#ff59bc",
	"#ff9c9c", "#ffd39c", "#ffff9c", "#e2ff9c", "#9cff9c", "#9cffdb", "#9cffff", "#9cd3ff", "#9c9cff", "#dc9cff", "#ff9cff", "#ff94d3",
	"#000000", "#131313", "#282828", "#363636", "#4d4d4d", "#656565", "#818181", "#9f9f9f", "#bcbcbc", "#e2e2e2", "#ffffff",
];

function colorCode(text, i) {
	// Reads 1-2 digits at text[i]; returns [color or null, next index].
	if (!isDigit(text[i])) {
		return [undefined, i];
	}
	let n = text[i];
	i++;
	if (isDigit(text[i])) {
		n += text[i];
		i++;
	}
	n = parseInt(n, 10);
	// 99 means "default colour"
	return [n < COLORS.length ? COLORS[n] : null, i];
}

// Splits mIRC-formatted text into runs of plain text with a style each:
// { text, bold, italic, underline, strike, mono, reverse, fg, bg }
// (fg/bg are CSS colours or null).
export function parse(text) {
	let runs = [];
	let style = {};
	let buf = "";
	function flush() {
		if (buf) {
			runs.push({ ...style, text: buf });
			buf = "";
		}
	}
	function toggle(name) {
		flush();
		style = { ...style, [name]: !style[name] };
	}
	for (let i = 0; i < text.length; i++) {
		let ch = text[i];
		switch (ch) {
		case BOLD: toggle("bold"); break;
		case ITALIC: toggle("italic"); break;
		case UNDERLINE: toggle("underline"); break;
		case STRIKETHROUGH: toggle("strike"); break;
		case MONOSPACE: toggle("mono"); break;
		case REVERSE_COLOR: toggle("reverse"); break;
		case RESET:
			flush();
			style = {};
			break;
		case COLOR: {
			flush();
			let [fg, j] = colorCode(text, i + 1);
			if (fg === undefined) {
				style = { ...style, fg: null, bg: null };
				break;
			}
			let bg = style.bg;
			if (text[j] === "," && isDigit(text[j + 1])) {
				[bg, j] = colorCode(text, j + 1);
			}
			style = { ...style, fg, bg };
			i = j - 1;
			break;
		}
		case COLOR_HEX: {
			flush();
			if (!isHexColor(text.slice(i + 1))) {
				style = { ...style, fg: null, bg: null };
				break;
			}
			let fg = "#" + text.slice(i + 1, i + 1 + HEX_COLOR_LENGTH);
			let bg = style.bg;
			i += HEX_COLOR_LENGTH;
			if (text[i + 1] === "," && isHexColor(text.slice(i + 2))) {
				bg = "#" + text.slice(i + 2, i + 2 + HEX_COLOR_LENGTH);
				i += 1 + HEX_COLOR_LENGTH;
			}
			style = { ...style, fg, bg };
			break;
		}
		default:
			buf += ch;
		}
	}
	flush();
	return runs;
}

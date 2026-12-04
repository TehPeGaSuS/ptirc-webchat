import { html, Component } from "../lib/index.js";
import { t } from "../lib/i18n.js";
import { COLORS } from "../lib/ansi.js";

// mIRC control codes, see https://modern.ircdocs.horse/formatting.html
export const FORMAT = {
	bold: "\x02",
	italic: "\x1D",
	underline: "\x1F",
	strike: "\x1E",
	color: "\x03",
	reset: "\x0F",
};

// Matching control characters is the point here.
// eslint-disable-next-line no-control-regex
export const FORMAT_CODES_RE = /[\x02\x03\x04\x0F\x11\x16\x1D\x1E\x1F]/;

const BASE_NAMES = [
	"white", "black", "blue", "green", "red", "brown", "magenta", "orange",
	"yellow", "light green", "cyan", "light cyan", "light blue", "pink", "grey", "light grey",
];

function colorName(i) {
	return i < BASE_NAMES.length ? `${i} (${t(BASE_NAMES[i])})` : String(i);
}

// IRCCloud-style formatting panel shown above the composer. It only picks
// what to apply; the composer inserts the codes (see Composer.applyFormat).
export default class Formatter extends Component {
	state = { target: "fg", more: false };

	render() {
		let { onFormat, onColor } = this.props;
		let swatch = (i) => html`
			<button
				type="button"
				class="formatter-swatch"
				style="background: ${COLORS[i]}"
				title=${t("Colour {name}", { name: colorName(i) })}
				aria-label=${t("Colour {name}", { name: colorName(i) })}
				onMouseDown=${(event) => event.preventDefault()}
				onClick=${() => onColor(i, this.state.target)}
			></button>
		`;
		let base = [];
		for (let i = 0; i < 16; i++) {
			base.push(swatch(i));
		}
		let extended = null;
		if (this.state.more) {
			let swatches = [];
			for (let i = 16; i < COLORS.length; i++) {
				swatches.push(swatch(i));
			}
			extended = html`<div class="formatter-swatches extended">${swatches}</div>`;
		}
		// onMouseDown preventDefault keeps the text selection in the input.
		let keep = (event) => event.preventDefault();
		let styleButton = (name, label, title, cls) => html`
			<button type="button" class="formatter-style ${cls}" title=${title} aria-label=${title}
				onMouseDown=${keep} onClick=${() => onFormat(name)}>${label}</button>
		`;
		return html`
			<div class="formatter" role="dialog" aria-label=${t("Text formatting")}>
				<div class="formatter-row">
					${styleButton("bold", "B", t("Bold (Ctrl+B)"), "b")}
					${styleButton("italic", "I", t("Italic (Ctrl+I)"), "i")}
					${styleButton("underline", "U", t("Underline (Ctrl+U)"), "u")}
					${styleButton("strike", "S", t("Strikethrough"), "s")}
					${styleButton("reset", "⌀", t("Clear formatting (Ctrl+O)"), "reset")}
					<div class="formatter-tabs" role="tablist">
						<button type="button" role="tab" aria-selected=${this.state.target === "fg"}
							onMouseDown=${keep} onClick=${() => this.setState({ target: "fg" })}>${t("Text")}</button>
						<button type="button" role="tab" aria-selected=${this.state.target === "bg"}
							onMouseDown=${keep} onClick=${() => this.setState({ target: "bg" })}>${t("Background")}</button>
					</div>
				</div>
				<div class="formatter-swatches">${base}</div>
				${extended}
				<button type="button" class="formatter-more" onMouseDown=${keep}
					onClick=${() => this.setState((s) => ({ more: !s.more }))}
				>${this.state.more ? t("Fewer colours") : t("More colours")}</button>
			</div>
		`;
	}
}

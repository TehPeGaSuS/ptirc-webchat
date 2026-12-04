import { html, Component, createRef } from "../lib/index.js";
import { t, getLanguage } from "../lib/i18n.js";

// Desktop-only emoji picker (emoji-picker-element, Apache-2.0). The picker
// code and its emoji data (self-hosted, no CDN) are only fetched the first
// time the picker is opened; the data is then cached in IndexedDB.

// emoji-data.json is copied next to index.html by "npm run build" (into
// dist/) and by "npm install" (repo root, for the dev server).
const DATA_URL = new URL("emoji-data.json", window.location.href).href;

export function hasFinePointer() {
	return window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

const emojiIcon = html`
	<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		<circle cx="12" cy="12" r="9"/>
		<path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/>
		<path d="M9 9.5h.01M15 9.5h.01" stroke-width="2.6"/>
	</svg>
`;

// Emoticons tab, like GBoard's ":-)" key: plain text, so everyone on IRC
// sees the same thing.
const EMOTICONS = [
	["Happy", ["(◕‿◕)", "(´▽`)", "ヽ(•‿•)ノ", "(＾▽＾)", "(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧", "٩(◕‿◕)۶", "(￣▽￣)", "(≧◡≦)", "(^_^)", "(*^‿^*)", "\\(^o^)/", "(o^▽^o)", "(•̀ᴗ•́)و"]],
	["Love", ["(♥ω♥)", "(´∀`)♡", "(｡♥‿♥｡)", "♡(˘▽˘>ԅ( ˘⌣˘)", "(づ｡◕‿‿◕｡)づ", "(っ˘з(˘⌣˘ )", "(*˘︶˘*).｡.:*♡", "<3"]],
	["Sad", ["(╥﹏╥)", "(ಥ﹏ಥ)", "(._.)", "(T_T)", "(｡•́︿•̀｡)", "( ˘︹˘ )", "(;_;)", "(っ˘̩╭╮˘̩)っ"]],
	["Angry", ["(╬ Ò﹏Ó)", "(ಠ益ಠ)", "(ノಠ益ಠ)ノ", "ಠ_ಠ", "(¬_¬)", "(눈_눈)", ">:("]],
	["Tables", ["(╯°□°)╯︵ ┻━┻", "┬─┬ノ( º _ ºノ)", "┻━┻ ︵ヽ(`Д´)ﾉ︵ ┻━┻", "(ノ°Д°）ノ︵ ┻━┻", "┬─┬ ¯\\_(ツ)"]],
	["Shrug & more", ["¯\\_(ツ)_/¯", "( ͡° ͜ʖ ͡°)", "(•_•) ( •_•)>⌐■-■ (⌐■_■)", "(☞ﾟヮﾟ)☞", "☜(ﾟヮﾟ☜)", "(ง'̀-'́)ง", "(⊙_⊙)", "(°ロ°)", "¯\\(°_o)/¯", "( ˘ω˘ )zzZ"]],
	["Animals", ["ʕ•ᴥ•ʔ", "(=^･ω･^=)", "(=①ω①=)", "U・ᴥ・U", "(・⊝・)", "<コ:彡", "><(((('>", "🐟<"]],
	["Classic", [":)", ":D", ";)", ":P", ":(", ":'(", ":O", "XD", "^_^", "-_-", "o/", "\\o/", ":3", "</3"]],
];

const TAB_KEY = "ptirc_emoji_tab";
const RECENT_KEY = "ptirc_recent_emoticons";

function loadRecent() {
	try {
		let l = JSON.parse(localStorage.getItem(RECENT_KEY));
		return Array.isArray(l) ? l.filter((x) => typeof x === "string") : [];
	} catch {
		return [];
	}
}

export class EmojiPicker extends Component {
	container = createRef();
	picker = null;

	constructor(props) {
		super(props);
		let tab = null;
		try {
			tab = localStorage.getItem(TAB_KEY);
		} catch {
			// private mode
		}
		this.state = { tab: tab === "emoticons" ? "emoticons" : "emoji", recent: loadRecent() };
	}

	async componentDidMount() {
		await import("../node_modules/emoji-picker-element/picker.js");
		if (!this.container.current) {
			return;
		}
		let picker = document.createElement("emoji-picker");
		picker.dataSource = DATA_URL;
		// The picker's own labels (search box, categories); emoji names and
		// search stay English, as the data is.
		if (getLanguage() === "pt-PT") {
			try {
				picker.i18n = (await import("../node_modules/emoji-picker-element/i18n/pt_PT.js")).default;
			} catch {
				// keep English
			}
		}
		picker.addEventListener("emoji-click", (event) => {
			let unicode = event.detail.unicode;
			if (unicode) {
				this.props.onPick(unicode);
			}
		});
		this.container.current.appendChild(picker);
		this.picker = picker;
		if (this.state.tab === "emoji") {
			this.focusSearch();
		} else {
			this.props.onFocusInput?.();
		}
	}

	componentWillUnmount() {
		this.picker?.remove();
	}

	focusSearch() {
		// Put the cursor in the search box.
		requestAnimationFrame(() => {
			this.picker?.shadowRoot?.querySelector("input")?.focus();
		});
	}

	setTab(tab) {
		this.setState({ tab });
		try {
			localStorage.setItem(TAB_KEY, tab);
		} catch {
			// private mode
		}
		if (tab === "emoji") {
			this.focusSearch();
		} else {
			// typing goes on in the message box; Enter sends
			this.props.onFocusInput?.();
		}
	}

	pickEmoticon(text) {
		let recent = [text, ...this.state.recent.filter((x) => x !== text)].slice(0, 12);
		this.setState({ recent });
		try {
			localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
		} catch {
			// private mode
		}
		this.props.onPick(text, true);
	}

	renderEmoticons() {
		let groups = EMOTICONS;
		if (this.state.recent.length > 0) {
			groups = [["Recent", this.state.recent], ...groups];
		}
		return html`
			<div class="emoticons">
				<div class="emoticon-groups">
					${groups.map(([name]) => html`
						<button
							type="button"
							onMouseDown=${(event) => event.preventDefault()}
							onClick=${() => this.base.querySelector(`[data-group="${name}"]`)?.scrollIntoView({ block: "start" })}
						>${t(name)}</button>
					`)}
				</div>
				<div class="emoticon-list">
					${groups.map(([name, items]) => html`
						<section data-group=${name}>
							<h4>${t(name)}</h4>
							<div class="emoticon-grid">
								${items.map((text) => html`
									<button
										type="button"
										title=${text}
										onMouseDown=${(event) => event.preventDefault()}
										onClick=${() => this.pickEmoticon(text)}
									><span>${text}</span></button>
								`)}
							</div>
						</section>
					`)}
				</div>
			</div>
		`;
	}

	render() {
		let tab = this.state.tab;
		return html`
			<div
				class="emoji-popup"
				onKeyDown=${(event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						this.props.onClose();
					}
				}}
			>
				<div class="emoji-pane" ref=${this.container} hidden=${tab !== "emoji"}></div>
				${tab === "emoticons" ? this.renderEmoticons() : null}
				<div class="emoji-tabs" role="tablist">
					<button
						type="button"
						role="tab"
						aria-selected=${tab === "emoji"}
						class=${tab === "emoji" ? "active" : ""}
						onMouseDown=${(event) => event.preventDefault()}
						onClick=${() => this.setTab("emoji")}
						title=${t("Emoji")}
					>😀</button>
					<button
						type="button"
						role="tab"
						aria-selected=${tab === "emoticons"}
						class=${tab === "emoticons" ? "active" : ""}
						onMouseDown=${(event) => event.preventDefault()}
						onClick=${() => this.setTab("emoticons")}
						title=${t("Emoticons")}
					>:-)</button>
				</div>
			</div>
		`;
	}
}

export function EmojiButton({ open, onToggle }) {
	return html`
		<button
			type="button"
			id="composer-emoji"
			class=${open ? "active" : ""}
			title=${t("Emoji")}
			aria-label=${t("Emoji")}
			aria-expanded=${open}
			onMouseDown=${(event) => event.preventDefault()}
			onClick=${onToggle}
		>${emojiIcon}</button>
	`;
}

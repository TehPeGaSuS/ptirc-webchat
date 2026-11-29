import { html, Component, createRef } from "../lib/index.js";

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

export class EmojiPicker extends Component {
	container = createRef();
	picker = null;

	async componentDidMount() {
		await import("../node_modules/emoji-picker-element/picker.js");
		if (!this.container.current) {
			return;
		}
		let picker = document.createElement("emoji-picker");
		picker.dataSource = DATA_URL;
		picker.addEventListener("emoji-click", (event) => {
			let unicode = event.detail.unicode;
			if (unicode) {
				this.props.onPick(unicode);
			}
		});
		this.container.current.appendChild(picker);
		this.picker = picker;
		// Put the cursor in the search box.
		requestAnimationFrame(() => {
			picker.shadowRoot?.querySelector("input")?.focus();
		});
	}

	componentWillUnmount() {
		this.picker?.remove();
	}

	render() {
		return html`
			<div
				class="emoji-popup"
				ref=${this.container}
				onKeyDown=${(event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						this.props.onClose();
					}
				}}
			></div>
		`;
	}
}

export function EmojiButton({ open, onToggle }) {
	return html`
		<button
			type="button"
			id="composer-emoji"
			class=${open ? "active" : ""}
			title="Emoji"
			aria-label="Emoji"
			aria-expanded=${open}
			onMouseDown=${(event) => event.preventDefault()}
			onClick=${onToggle}
		>${emojiIcon}</button>
	`;
}

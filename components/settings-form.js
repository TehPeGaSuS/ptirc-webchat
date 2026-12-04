import { html, Component } from "../lib/index.js";
import { DEFAULT_IGNORE_CHARS } from "../lib/nickmatch.js";
import Avatar, { isAllowedAvatar } from "./avatar.js";
import IgnoreList from "./ignore-list.js";
import { t, LANGUAGES, getLanguage, setLanguage } from "../lib/i18n.js";

const THEMES = [
	["auto", "Auto (Cloud / Cloud Ash, follows system)"],
	["cloud", "Cloud"],
	["cloud-ash", "Cloud Ash"],
	["cloud-dusk", "Cloud Dusk"],
	["cloud-emerald", "Cloud Emerald"],
	["cloud-orchid", "Cloud Orchid"],
	["cloud-rust", "Cloud Rust"],
	["cloud-sand", "Cloud Sand"],
	["cloud-tropic", "Cloud Tropic"],
];

const PANE_KEY = "settingsPane";
const UI_STATE = ["pane", "paneOpen", "avatarStatus", "avatarError"];

// Settings, in panes like ZoiteChat's preferences: a list of sections on
// the left, one section on the right (on phones: the list, then the section
// with a back button). Rows are IRCCloud-style: a label, an explanation and
// a switch (or a select/slider/text field) on the right.
export default class SettingsForm extends Component {
	constructor(props) {
		super(props);

		let s = props.settings;
		this.state = {
			...s,
			fontSize: s.fontSize ?? ({ small: 12, large: 17 }[s.textSize] || 14),
			nickIgnoreChars: s.nickIgnoreChars ?? DEFAULT_IGNORE_CHARS,
			highlightWords: s.highlightWords || "",
		};
		let pane = props.pane;
		if (!pane) {
			try {
				pane = localStorage.getItem(PANE_KEY);
			} catch {
				pane = null;
			}
		}
		// paneOpen only matters on phones: opened at a given pane (e.g. by
		// /ignore) shows it directly, otherwise the list comes first.
		this.state.pane = pane;
		this.state.paneOpen = Boolean(props.pane);

		this.handleInput = this.handleInput.bind(this);
		this.handleSubmit = this.handleSubmit.bind(this);
	}

	handleInput(event) {
		let target = event.target;
		if (!target.name) {
			return; // e.g. the ignore list's add field
		}
		let value = target.type === "checkbox" ? target.checked : target.value;
		this.setState({ [target.name]: value }, () => {
			// UI state of this form isn't a setting
			let settings = { ...this.state };
			for (let k of UI_STATE) {
				delete settings[k];
			}
			this.props.onChange(settings);
		});
	}

	handleSubmit(event) {
		event.preventDefault();
		this.props.onClose();
	}

	async handleAvatarFile(event) {
		let file = event.target.files && event.target.files[0];
		event.target.value = "";
		if (!file) {
			return;
		}
		this.setState({ avatarStatus: "Uploading…", avatarError: false });
		try {
			await this.props.avatar.onUpload(file);
			this.setState({ avatarStatus: "Avatar updated.", avatarError: false });
		} catch (err) {
			this.setState({ avatarStatus: err.message, avatarError: true });
		}
	}

	avatarRow() {
		let av = this.props.avatar;
		if (!av) {
			return null;
		}
		let hint = av.account
			? t("Kept for your account {account}, in any client that shows avatars.", { account: av.account })
			: t("You're not logged in: this browser re-sends it each time you connect.");
		return html`
			<h3 class="settings-section">${t("Profile")}</h3>
			<div class="setting-row avatar-setting">
				<span class="setting-text">
					<span class="setting-label">${t("Avatar")}</span>
					<span class="setting-hint">${hint} ${t("JPEG, PNG, GIF or WebP; cropped to a square.")}</span>
					${av.user && isAllowedAvatar(av.user.avatar) ? html`
						<span class="setting-hint avatar-link">
							<a href=${av.user.avatar} target="_blank" rel="noopener noreferrer">${av.user.avatar.replace(/^https?:\/\//, "").replace(/\?.*$/, "")}</a>
						</span>
					` : null}
					${this.state.avatarStatus ? html`
						<span class="setting-hint${this.state.avatarError ? " error-text" : ""}" role="status">${t(this.state.avatarStatus)}</span>
					` : null}
				</span>
				<span class="avatar-setting-controls">
					<${Avatar} nick=${av.nick} user=${av.user}/>
					<input
						type="file"
						accept="image/jpeg,image/png,image/gif,image/webp"
						hidden
						ref=${(el) => (this.avatarInput = el)}
						onInput=${(e) => e.stopPropagation()}
						onChange=${(e) => this.handleAvatarFile(e)}
					/>
					<button type="button" onClick=${() => this.avatarInput && this.avatarInput.click()}>${t("Change…")}</button>
					${av.user && av.user.avatar ? html`
						<button type="button" onClick=${() => {
							av.onRemove();
							this.setState({ avatarStatus: "Avatar removed.", avatarError: false });
						}}>${t("Remove")}</button>
					` : null}
				</span>
			</div>
		`;
	}

	showPane(pane) {
		this.setState({ pane, paneOpen: true });
		try {
			localStorage.setItem(PANE_KEY, pane);
		} catch {
			// private mode: just don't remember it
		}
	}

	registerProtocol() {
		let url = window.location.origin + window.location.pathname + "?open=%s";
		try {
			navigator.registerProtocolHandler("irc", url);
			navigator.registerProtocolHandler("ircs", url);
		} catch (err) {
			console.error("Failed to register protocol handler: ", err);
		}
	}

	// A row with a switch. on: whether the setting is on (defaults differ
	// per setting, so the caller decides); sub: indented under a master.
	toggle(name, label, hint, { on, disabled = false, sub = false } = {}) {
		if (on === undefined) {
			on = this.state[name] !== false;
		}
		return html`
			<label class="setting-row${sub ? " sub" : ""}${disabled ? " disabled" : ""}">
				<span class="setting-text">
					<span class="setting-label">${t(label)}</span>
					${hint ? html`<span class="setting-hint">${t(hint)}</span>` : null}
				</span>
				<input type="checkbox" role="switch" class="switch" name=${name} checked=${on} disabled=${disabled}/>
			</label>
		`;
	}

	select(name, label, hint, options, value) {
		return html`
			<label class="setting-row">
				<span class="setting-text">
					<span class="setting-label">${t(label)}</span>
					${hint ? html`<span class="setting-hint">${t(hint)}</span>` : null}
				</span>
				<select name=${name}>
					${options.map(([v, text]) => html`<option value=${v} selected=${v === value}>${t(text)}</option>`)}
				</select>
			</label>
		`;
	}

	text(name, label, hint, placeholder, cls) {
		return html`
			<label class="setting-row setting-row-stacked">
				<span class="setting-text">
					<span class="setting-label">${t(label)}</span>
					${hint ? html`<span class="setting-hint">${t(hint)}</span>` : null}
				</span>
				<input type="text" name=${name} value=${this.state[name]} placeholder=${placeholder && t(placeholder)} class=${cls}/>
			</label>
		`;
	}

	render() {
		let st = this.state;
		let formatOff = st.formatMessages === false;
		let previewsOff = st.previews === false;

		let protocolHandler = null;
		if (this.props.showProtocolHandler) {
			protocolHandler = html`
				<div class="setting-row">
					<span class="setting-text">
						<span class="setting-label">${t("Default IRC client")}</span>
						<span class="setting-hint">${t("Open irc:// and ircs:// links with Cirrus in this browser.")}</span>
					</span>
					<button type="button" onClick=${() => this.registerProtocol()}>${t("Enable")}</button>
				</div>
			`;
		}

		let panes = [];
		if (this.props.avatar) {
			panes.push(["profile", "Profile", this.avatarRow()]);
		}
		panes.push(["display", "Display", html`
			<label class="setting-row">
				<span class="setting-text">
					<span class="setting-label">${t("Language")}</span>
					<span class="setting-hint">${t("Reloads the page, so the connection restarts.")}</span>
				</span>
				<select onChange=${(event) => {
					if (setLanguage(event.target.value)) {
						window.location.reload();
					}
				}}>
					${LANGUAGES.map((l) => html`<option value=${l.code} lang=${l.code} selected=${l.code === getLanguage()}>${l.label}</option>`)}
				</select>
			</label>
			${this.select("theme", "Theme", null, THEMES, st.theme || "auto")}
			${this.select("density", "Layout", "Compact: nick and message in columns. Extended: avatars, nick above the message.", [
				["compact", "Compact"],
				["extended", "Extended"],
			], st.density === "extended" ? "extended" : "compact")}
			${this.select("avatarShape", "Avatar shape", "In the extended layout and the user list.", [
				["round", "Round"],
				["square", "Square"],
			], st.avatarShape === "square" ? "square" : "round")}
			<label class="setting-row">
				<span class="setting-text">
					<span class="setting-label">${t("Text size")}</span>
				</span>
				<span class="font-size-setting">
					<input type="range" name="fontSize" min="10" max="22" step="1" value=${st.fontSize}/>
					<output>${st.fontSize}px</output>
				</span>
			</label>
			${this.toggle("monospace", "Monospace font", "In the chat log.")}
		`]);
		panes.push(["messages", "Messages", html`
			<h3 class="settings-section">${t("Layout")}</h3>
			${this.select("timestamps", "Timestamps", "The extended layout always shows them on the right.", [
				["right", "Right"],
				["left", "Left"],
			], st.timestamps === "left" ? "left" : "right")}
			${this.toggle("clock24", "24-hour clock", null)}
			${this.toggle("secondsInTimestamps", "Show seconds", null, { on: st.secondsInTimestamps !== false })}
			${this.toggle("groupMembers", "Group members by rank", "Owners, admins, ops, voiced… in coloured sections.")}
			${this.toggle("showRealnames", "Show real names", "After the nick, in the extended layout.", { on: st.showRealnames === true })}
			${this.toggle("modeSymbols", "Show usermode symbols", "@, +, etc. before nicks in messages and the member list.")}
			${this.toggle("nickColors", "Colourise nicknames", null)}
			${this.toggle("mentionColors", "Colourise mentions", "Nicks mentioned in messages take that person's colour.")}
			${this.toggle("composerNick", "Show my nick next to the message box", null)}
			${this.toggle("composerModes", "…with my user modes", "e.g. (+iw)", { disabled: st.composerNick === false, sub: true })}

			<h3 class="settings-section">${t("Chat & embeds")}</h3>
			${this.select("bufferEvents", "Joins, parts and nick changes", null, [
				["fold", "Show, collapsed"],
				["expand", "Show, expanded"],
				["hide", "Hide"],
			], st.bufferEvents || "fold")}
			${this.toggle("shareTyping", "Share typing status", "Others' \"is typing…\" is only shown while you share yours.")}
			${this.toggle("previews", "Show previews", null)}
			${this.props.hasFilehost ? this.toggle("previewUploads", "Embed uploaded files", "Images, video and audio uploaded to the bouncer.", { disabled: previewsOff, sub: true }) : null}
			${this.toggle("previewThirdParty", "Embed 3rd party media", "May reveal your IP address to external site operators.", { on: st.previewThirdParty === true, disabled: previewsOff, sub: true })}
			${this.toggle("formatMessages", "Format messages", null)}
			${this.toggle("formatColors", "Format colours", "Colours, bold, italic and underline.", { disabled: formatOff, sub: true })}
			${this.toggle("formatCode", "Format code", "`print('hello world')` and ```multi-line snippets```", { disabled: formatOff, sub: true })}
			${this.toggle("formatQuotes", "Format quoted text", "> The quick brown fox jumped over the lazy dog", { disabled: formatOff, sub: true })}
		`]);
		panes.push(["composing", "Composing", html`
			${this.toggle("confirmLongMessages", "Ask to send text snippets", this.props.hasFilehost ? "Prompt before sending more than 3 IRC lines; offers to upload them as a text file." : "Prompt before sending more than 3 IRC lines.")}
			${this.toggle("confirmPart", "Ask before leaving a channel", "When clicking Leave or closing a channel; a typed /part never asks.")}
			${this.toggle("suggestAsYouType", "Suggest nicknames as you type", null)}
			${this.toggle("suggestAt", "Suggest nicknames after @", "@ru → rui")}
			${this.text("nickIgnoreChars", "Ignore when matching nicks", "Typing \"rui\" also finds _rui_, [rui] and rui|away. Also used by Tab.", "", "settings-short")}
			${this.toggle("sendUnknownCommands", "Send unknown /commands to the server", "e.g. /ns identify …", { on: st.sendUnknownCommands === true })}
		`]);
		panes.push(["notifications", "Notifications", html`
			${this.text("highlightWords", "Highlight words", "Besides your nick. Separate with commas or spaces; whole words, any case.", "e.g. pegasus, ptirc")}
			${this.toggle("notifyAll", "Notify on all channel messages", "Default for conversations; each one can override it in its Display options.", { on: st.notifyAll === true })}
			${this.toggle("unreadCounts", "Show unread message indicators", "Unread counts in the channel list; mentions always show.")}
			${this.toggle("muteAll", "Mute notifications", "Default for conversations; each one can override it in its Display options.", { on: st.muteAll === true })}
		`]);
		let ignoreCount = (this.props.ignores || []).length;
		panes.push(["ignores", t("Ignored users") + (ignoreCount ? ` (${ignoreCount})` : ""), html`
			<${IgnoreList}
				ignores=${this.props.ignores}
				onIgnore=${this.props.onIgnore}
				onUnignore=${this.props.onUnignore}
			/>
		`]);
		if (protocolHandler) {
			panes.push(["browser", "This browser", protocolHandler]);
		}

		let current = panes.find(([id]) => id === st.pane) || panes[0];

		return html`
			<form class="settings-form${st.paneOpen ? " pane-open" : ""}" onInput=${this.handleInput} onSubmit=${this.handleSubmit}>
				<div class="settings-panes">
					<nav class="settings-nav" aria-label=${t("Settings sections")}>
						${panes.map(([id, label]) => html`
							<button
								type="button"
								class=${id === current[0] ? "active" : ""}
								aria-current=${id === current[0] ? "page" : null}
								onClick=${() => this.showPane(id)}
							>${id === "ignores" ? label : t(label)}</button>
						`)}
					</nav>
					<div class="settings-pane" key=${current[0]}>
						<div class="settings-pane-header">
							<button type="button" class="settings-back" onClick=${() => this.setState({ paneOpen: false })} aria-label=${t("All settings")}>‹</button>
							<h3>${current[0] === "ignores" ? current[1] : t(current[1])}</h3>
						</div>
						${current[2]}
					</div>
				</div>

				<div class="settings-buttons">
					<button type="button" class="danger" onClick=${() => this.props.onDisconnect()}>
						${t("Disconnect")}
					</button>
					<button>
						${t("Close")}
					</button>
				</div>
			</form>
		`;
	}
}

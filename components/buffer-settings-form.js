import { html, Component } from "../lib/index.js";
import { t } from "../lib/i18n.js";

// Per-conversation display options (IRCCloud's "Display Options"): the
// same switches as the global settings, but for one channel or query.
// Only switches that end up different from the global setting are saved.

// key -> [label, default when unset in global settings]
const OPTIONS = [
	["unreadCounts", "Show unread message indicator", true],
	["notifyAll", "Notify on all messages", false],
	["muteAll", "Mute notifications", false],
	["showEvents", "Show nick changes, joins and parts", true],
	["collapseEvents", "Collapse nick changes, joins and parts", true],
	["suggestAsYouType", "Suggest nicknames as you type", true],
	["previewUploads", "Embed uploaded files", true],
	["previewThirdParty", "Embed external media", false],
	["formatColors", "Format colours", true],
	["shareTyping", "Share typing status", true],
];

// Settings object -> switch values.
export function toSwitches(settings) {
	let out = {};
	for (let [key, , def] of OPTIONS) {
		if (key === "showEvents") {
			out[key] = settings.bufferEvents !== "hide";
		} else if (key === "collapseEvents") {
			out[key] = (settings.bufferEvents || "fold") === "fold";
		} else {
			out[key] = def ? settings[key] !== false : settings[key] === true;
		}
	}
	return out;
}

// Switch values -> settings keys (bufferEvents from the two event switches).
function fromSwitches(switches) {
	let out = {};
	for (let [key] of OPTIONS) {
		if (key !== "showEvents" && key !== "collapseEvents") {
			out[key] = switches[key];
		}
	}
	out.bufferEvents = !switches.showEvents ? "hide" : (switches.collapseEvents ? "fold" : "expand");
	return out;
}

export default class BufferSettingsForm extends Component {
	constructor(props) {
		super(props);
		this.state = toSwitches(props.effective);
		this.handleSubmit = this.handleSubmit.bind(this);
	}

	handleSubmit(event) {
		event.preventDefault();
		// Keep only what differs from the global settings.
		let wanted = fromSwitches(this.state);
		let global = fromSwitches(toSwitches(this.props.global));
		let overrides = {};
		for (let [key, value] of Object.entries(wanted)) {
			if (value !== global[key]) {
				overrides[key] = value;
			}
		}
		this.props.onSave(overrides);
	}

	render() {
		let row = ([key, label]) => {
			let disabled = key === "collapseEvents" && !this.state.showEvents;
			return html`
				<label class="setting-row${key === "collapseEvents" ? " sub" : ""}${disabled ? " disabled" : ""}">
					<span class="setting-text"><span class="setting-label">${t(label)}</span></span>
					<input
						type="checkbox"
						role="switch"
						class="switch"
						checked=${this.state[key]}
						disabled=${disabled}
						onChange=${(event) => this.setState({ [key]: event.target.checked })}
					/>
				</label>
			`;
		};
		return html`
			<form class="settings-form" onSubmit=${this.handleSubmit}>
				<p class="setting-hint">${t("For {name} only. Everything else follows your Settings.", { name: this.props.name })}</p>
				${OPTIONS.map(row)}
				<div class="settings-buttons">
					<button type="button" class="secondary" onClick=${() => this.props.onReset()}>${t("Reset to defaults")}</button>
					<span>
						<button type="button" class="secondary" onClick=${() => this.props.onClose()}>${t("Cancel")}</button>
						${" "}
						<button>${t("Save")}</button>
					</span>
				</div>
			</form>
		`;
	}
}

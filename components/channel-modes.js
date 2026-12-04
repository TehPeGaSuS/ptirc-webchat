import { html, Component } from "../lib/index.js";
import { t, tx } from "../lib/i18n.js";

// What common channel modes do (UnrealIRCd names, which most ircds share).
// Only modes the server lists in CHANMODES are shown.
const FLAG_LABELS = {
	n: "No messages from outside",
	t: "Only ops change the topic",
	i: "Invite only",
	m: "Moderated (only voiced+ speak)",
	s: "Secret",
	p: "Private",
	R: "Only registered users can join",
	M: "Only registered users can speak",
	c: "Block colours",
	S: "Strip colours",
	C: "No CTCPs",
	N: "No nick changes",
	T: "No notices",
	K: "No /knock",
	V: "No invites",
	Q: "No kicks",
	G: "Censor bad words",
	z: "Only TLS users can join",
	D: "Delay showing joins",
};

export default class ChannelModes extends Component {
	state = { key: "", limit: "" };

	setKey = () => {
		this.set("k", true, this.state.key.trim());
		this.setState({ key: "" });
	};

	setLimit = () => {
		this.set("l", true, String(parseInt(this.state.limit, 10)));
		this.setState({ limit: "" });
	};

	componentDidMount() {
		// The current modes come back as a 324 and land in buffer.chanModes.
		this.props.onRefresh();
	}

	set(mode, add, arg) {
		this.props.onMode((add ? "+" : "-") + mode, arg);
	}

	render() {
		let { buffer, chanModes: [, b, c, d], canEdit } = this.props;
		let modes = buffer.chanModes;
		if (!modes) {
			return html`<p>${t("Loading the channel's modes…")}</p>`;
		}
		let flags = Array.from(d).filter((m) => FLAG_LABELS[m]);
		let unknown = Array.from(modes.keys()).filter((m) => !FLAG_LABELS[m] && m !== "k" && m !== "l");
		let hasKey = b.includes("k"), hasLimit = c.includes("l");
		let key = modes.get("k"), limit = modes.get("l");
		return html`
			<div class="channel-modes">
				${canEdit ? null : html`<p class="channel-modes-note">${t("Only channel ops can change these.")}</p>`}
				<div class="channel-modes-flags">
					${flags.map((m) => html`
						<label key=${m}>
							<input
								type="checkbox"
								checked=${modes.has(m)}
								disabled=${!canEdit}
								onChange=${(event) => this.set(m, event.target.checked)}
							/>
							<code>${m}</code> ${t(FLAG_LABELS[m])}
						</label>
					`)}
				</div>
				${hasKey ? html`
					<div class="channel-modes-arg">
						<span><code>k</code> ${tx("Key (password): {value}", { value: key ? html`<strong>${key === true ? t("set") : key}</strong>` : t("none") })}</span>
						${canEdit ? html`
							<input type="text" placeholder=${t("new key")} value=${this.state.key} onInput=${(e) => this.setState({ key: e.target.value })}/>
							<button type="button" disabled=${!this.state.key.trim() || /\s/.test(this.state.key.trim())} onClick=${this.setKey}>${t("Set")}</button>
							${key ? html`<button type="button" onClick=${() => this.set("k", false, key === true ? "*" : key)}>${t("Remove")}</button>` : null}
						` : null}
					</div>
				` : null}
				${hasLimit ? html`
					<div class="channel-modes-arg">
						<span><code>l</code> ${tx("User limit: {value}", { value: limit ? html`<strong>${limit}</strong>` : t("none") })}</span>
						${canEdit ? html`
							<input type="number" min="1" placeholder=${t("users")} value=${this.state.limit} onInput=${(e) => this.setState({ limit: e.target.value })}/>
							<button type="button" disabled=${!(parseInt(this.state.limit, 10) > 0)} onClick=${this.setLimit}>${t("Set")}</button>
							${limit ? html`<button type="button" onClick=${() => this.set("l", false)}>${t("Remove")}</button>` : null}
						` : null}
					</div>
				` : null}
				${unknown.length > 0 ? html`
					<p class="channel-modes-other">${tx("Other modes: {modes}", { modes: html`<code>+${unknown.join("")}</code>` })}</p>
				` : null}
			</div>
		`;
	}
}

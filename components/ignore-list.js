import { html, Component } from "../lib/index.js";
import { t } from "../lib/i18n.js";

// Settings → Ignored users: the masks ignored in this browser, with Remove
// buttons and a field to add one. /ignore with no arguments opens it.
export default class IgnoreList extends Component {
	state = { mask: "" };

	constructor(props) {
		super(props);
		this.handleSubmit = this.handleSubmit.bind(this);
	}

	handleSubmit(event) {
		if (event) {
			event.preventDefault();
		}
		let mask = this.state.mask.trim();
		if (!mask) {
			return;
		}
		this.props.onIgnore(mask);
		this.setState({ mask: "" });
	}

	render() {
		let ignores = this.props.ignores || [];
		return html`
			<div class="ignore-dialog">
				<p class="setting-hint">
					${t("Messages from these users are hidden, in this browser only; they aren't told. A plain nick becomes nick!*@*, so a nick change escapes it: use *!*@host for that.")}
				</p>
				${ignores.length === 0 ? html`
					<p class="setting-hint ignore-empty">${t("Nobody is ignored.")}</p>
				` : html`
					<ul class="ignore-list">
						${ignores.map((mask) => html`
							<li key=${mask}>
								<code>${mask}</code>
								<button type="button" onClick=${() => this.props.onUnignore(mask)}>${t("Remove")}</button>
							</li>
						`)}
					</ul>
				`}
				<div class="ignore-add">
					<input
						type="text"
						placeholder=${t("nick or nick!user@host")}
						aria-label=${t("Nick or mask to ignore")}
						value=${this.state.mask}
						onInput=${(event) => this.setState({ mask: event.target.value })}
						onKeyDown=${(event) => event.key === "Enter" && this.handleSubmit(event)}
						autocapitalize="off"
						autocorrect="off"
						spellcheck="false"
					/>
					<button type="button" disabled=${!this.state.mask.trim()} onClick=${this.handleSubmit}>${t("Ignore")}</button>
				</div>
			</div>
		`;
	}
}

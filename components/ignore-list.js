import { html, Component } from "../lib/index.js";

// "Ignored users" dialog: the masks ignored in this browser, with Remove
// buttons and a field to add one. Opened by /ignore and from Settings.
export default class IgnoreList extends Component {
	state = { mask: "" };

	constructor(props) {
		super(props);
		this.handleSubmit = this.handleSubmit.bind(this);
	}

	handleSubmit(event) {
		event.preventDefault();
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
					Messages from these users are hidden, in this browser only; they
					aren't told. A plain nick becomes nick!*@*, so a nick change
					escapes it: use *!*@host for that.
				</p>
				${ignores.length === 0 ? html`
					<p class="setting-hint ignore-empty">Nobody is ignored.</p>
				` : html`
					<ul class="ignore-list">
						${ignores.map((mask) => html`
							<li key=${mask}>
								<code>${mask}</code>
								<button type="button" onClick=${() => this.props.onUnignore(mask)}>Remove</button>
							</li>
						`)}
					</ul>
				`}
				<form class="ignore-add" onSubmit=${this.handleSubmit}>
					<input
						type="text"
						placeholder="nick or nick!user@host"
						aria-label="Nick or mask to ignore"
						value=${this.state.mask}
						onInput=${(event) => this.setState({ mask: event.target.value })}
						autocapitalize="off"
						autocorrect="off"
						spellcheck="false"
					/>
					<button type="submit" disabled=${!this.state.mask.trim()}>Ignore</button>
				</form>
			</div>
		`;
	}
}

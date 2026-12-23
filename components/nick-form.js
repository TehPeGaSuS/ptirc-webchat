import { html, Component } from "../lib/index.js";
import { t } from "../lib/i18n.js";

export default class NickForm extends Component {
	state = { nick: "" };

	constructor(props) {
		super(props);
		this.state.nick = props.nick || "";
		this.handleSubmit = this.handleSubmit.bind(this);
	}

	handleSubmit(event) {
		event.preventDefault();
		let nick = this.state.nick.trim();
		if (nick) {
			this.props.onSubmit(nick);
		}
	}

	render() {
		return html`
			<form onSubmit=${this.handleSubmit}>
				<label>
					${t("New nickname:")}<br/>
					<input
						type="text"
						name="nick"
						value=${this.state.nick}
						onInput=${(e) => this.setState({ nick: e.target.value.replace(/\s/g, "") })}
						ref=${(el) => el && !this.focused && (this.focused = true, el.focus(), el.select())}
						autocomplete="off"
						spellcheck="false"
						required
					/>
				</label>
				<br/><br/>
				<button>${t("Change")}</button>
			</form>
		`;
	}
}

import { html, Component } from "../lib/index.js";
import { t, tx } from "../lib/i18n.js";
import { getServerName } from "../state.js";

export default class ConfirmOpenBuffer extends Component {
	constructor(props) {
		super(props);
		this.handleSubmit = this.handleSubmit.bind(this);
	}

	handleSubmit(event) {
		event.preventDefault();
		this.props.onSubmit();
	}

	render() {
		let isChannel = this.props.client.isChannel(this.props.name);
		let name = html`<strong>${this.props.name}</strong>`;
		let question;
		if (this.props.bouncerNetwork) {
			let network = getServerName(this.props.server, this.props.bouncerNetwork);
			question = isChannel
				? tx("Do you want to open a new buffer for channel {name} on {network}?", { name, network })
				: tx("Do you want to open a new buffer for user {name} on {network}?", { name, network });
		} else {
			question = isChannel
				? tx("Do you want to open a new buffer for channel {name}?", { name })
				: tx("Do you want to open a new buffer for user {name}?", { name });
		}
		return html`
			<form onSubmit=${this.handleSubmit}>
				<p>
					${question}
				</p>
				<button>${t("Open")}</button>
			</form>
		`;
	}
}

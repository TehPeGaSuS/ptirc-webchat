import { html, Component } from "../lib/index.js";
import { t, tx } from "../lib/i18n.js";
import linkify from "../lib/linkify.js";

export default class RegisterForm extends Component {
	state = {
		code: "",
	};

	constructor(props) {
		super(props);

		this.handleInput = this.handleInput.bind(this);
		this.handleSubmit = this.handleSubmit.bind(this);
	}

	handleInput(event) {
		let target = event.target;
		let value = target.type === "checkbox" ? target.checked : target.value;
		this.setState({ [target.name]: value });
	}

	handleSubmit(event) {
		event.preventDefault();

		this.props.onSubmit(this.state.code);
	}

	render() {
		return html`
			<form onInput=${this.handleInput} onSubmit=${this.handleSubmit}>
				${this.props.nickserv ? html`
					<p>${tx("If NickServ accepted {account}, it sent a code to your e-mail. Enter it here to confirm the registration.", { account: html`<strong>${this.props.account}</strong>` })}</p>
				` : html`
					<p>${tx("Your account {account} has been created, but a verification code is required to complete the registration.", { account: html`<strong>${this.props.account}</strong>` })}</p>

					<p>${linkify(this.props.message)}</p>
				`}

				<label>
					${t("Verification code:")}<br/>
					<input type="text" name="code" value=${this.state.code} required autofocus autocomplete="off"/>
				</label>
				<br/><br/>

				<button>${t("Verify account")}</button>
			</form>
		`;
	}
}

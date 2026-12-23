import { html, Component } from "../lib/index.js";
import { t, tx } from "../lib/i18n.js";
import PasswordInput from "./password-input.js";

export default class RegisterForm extends Component {
	state = {
		email: "",
		password: "",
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

		this.props.onSubmit(this.state.email, this.state.password);
	}

	render() {
		return html`
			<form onInput=${this.handleInput} onSubmit=${this.handleSubmit}>
				${this.props.nick ? html`
					<p>${tx("Registers your current nickname, {nick}. NickServ's reply shows in the server tab.", { nick: html`<strong>${this.props.nick}</strong>` })}</p>
				` : null}
				${this.props.noEmail ? null : html`<label>
					${t("E-mail:")}<br/>
					<input
						type="email"
						name="email"
						value=${this.state.email}
						required=${this.props.emailRequired}
						placeholder=${this.props.emailRequired ? null : t("(optional)")}
						autofocus
					/>
				</label>
				<br/><br/>`}

				<label>
					${t("Password:")}<br/>
					<${PasswordInput} name="password" value=${this.state.password} required/>
				</label>
				<br/><br/>

				<button>${t("Register")}</button>
			</form>
		`;
	}
}

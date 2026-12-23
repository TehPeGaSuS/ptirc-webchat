import { html, Component, createRef } from "../lib/index.js";
import { t, tx, tc } from "../lib/i18n.js";
import linkify from "../lib/linkify.js";
import PasswordInput from "./password-input.js";
import { Logo } from "./branding.js";

export default class ConnectForm extends Component {
	state = {
		url: "",
		pass: "",
		nick: "",
		password: "",
		rememberMe: false,
		username: "",
		realname: "",
		autojoin: true,
		channels: "",
		account: "",
		authMode: "none",
		agreed: false,
	};
	nickInput = createRef();

	constructor(props) {
		super(props);

		this.handleInput = this.handleInput.bind(this);
		this.handleSubmit = this.handleSubmit.bind(this);

		if (props.params) {
			this.state = {
				...this.state,
				url: props.params.url || "",
				nick: props.params.nick || "",
				rememberMe: props.params.autoconnect || false,
				username: props.params.username || "",
				realname: props.params.realname || "",
				channels: (props.params.autojoin || []).join(" "),
			};
		}
	}

	handleInput(event) {
		let target = event.target;
		let value = target.type === "checkbox" ? target.checked : target.value;
		this.setState({ [target.name]: value });
	}

	handleSubmit(event) {
		event.preventDefault();

		if (this.props.connect) {
			this.submitPublic();
			return;
		}

		if (this.props.connecting) {
			return;
		}

		let params = {
			url: this.state.url,
			pass: this.state.pass,
			nick: this.state.nick,
			autoconnect: this.state.rememberMe,
			username: this.state.username,
			realname: this.state.realname,
			saslPlain: null,
			autojoin: [],
		};

		if (this.state.password) {
			params.saslPlain = {
				username: params.username || params.nick,
				password: this.state.password,
			};
		} else if (this.props.auth === "external") {
			params.saslExternal = true;
		} else if (this.props.auth === "oauth2") {
			params.saslOauthBearer = this.props.params.saslOauthBearer;
		}

		if (this.state.autojoin) {
			params.autojoin = this.props.params.autojoin || [];
		}

		this.props.onSubmit(params);
	}

	// Public webchat mode (config.connect): TheLounge-like guest form,
	// fixed server, editable channels, optional SASL PLAIN, agreement.
	submitPublic() {
		if (this.props.connecting) {
			return;
		}
		let sasl = this.state.authMode === "sasl";
		let autojoin = this.state.channels.split(/[\s,]+/)
			.filter((ch) => ch !== "")
			.map((ch) => /^[#&]/.test(ch) ? ch : "#" + ch);
		this.props.onSubmit({
			url: this.state.url,
			pass: "",
			nick: this.state.nick,
			autoconnect: false,
			// The ident comes from config (server.username), never from the
			// SASL account name.
			username: this.state.username,
			realname: this.state.realname,
			saslPlain: sasl ? {
				username: this.state.account || this.state.nick,
				password: this.state.password,
			} : null,
			autojoin,
		});
	}

	defaultTitle() {
		let network = this.props.branding && this.props.branding.network;
		return network ? t("Connect to {network}", { network }) : t("Connect to IRC");
	}

	renderPublic() {
		let cfg = this.props.connect;
		let disabled = this.props.connecting;

		let status = null;
		if (this.props.connecting) {
			status = html`<p>${t("Connecting...")}</p>`;
		} else if (this.props.error) {
			status = html`<p class="error-text">${linkify(this.props.error)}</p>`;
		}

		let saslFields = null;
		if (this.state.authMode === "sasl") {
			saslFields = html`
				<div class="connect-row">
					<span>${t("Username")}</span>
					<input type="username" name="account" value=${this.state.account} disabled=${disabled} placeholder=${this.state.nick} autocomplete="username"/>
				</div>
				<div class="connect-row">
					<span>${t("Password")}</span>
					<${PasswordInput} name="password" value=${this.state.password} disabled=${disabled} required autocomplete="current-password"/>
				</div>
			`;
		}

		let agreement = null;
		let ag = cfg.agreement;
		if (ag && (ag.privacy || ag.terms)) {
			let privacy = ag.privacy ? html`<a href=${ag.privacy} target="_blank" rel="noopener">${t("Privacy Policy")}</a>` : null;
			let terms = ag.terms ? html`<a href=${ag.terms} target="_blank" rel="noopener">${t("Terms of Service")}</a>` : null;
			let text;
			if (privacy && terms) {
				text = tx("I agree to the {privacy} and the {terms}", { privacy, terms });
			} else if (privacy) {
				text = tx("I agree to the {privacy}", { privacy });
			} else {
				text = tx("I agree to the {terms}", { terms });
			}
			agreement = html`
				<label class="connect-agreement">
					<input type="checkbox" name="agreed" checked=${this.state.agreed} disabled=${disabled} required/>
					${text}
				</label>
			`;
		}

		return html`
			<form class="connect-public" onInput=${this.handleInput} onSubmit=${this.handleSubmit}>
				<${Logo} branding=${this.props.branding} className="brand-connect"/>
				<h2>${tc(cfg.title) || this.defaultTitle()}</h2>

				<h3>${t("User preferences")}</h3>
				<div class="connect-row">
					<span>${t("Nick")}</span>
					<input type="username" name="nick" value=${this.state.nick} disabled=${disabled} ref=${this.nickInput} required autofocus/>
				</div>
				<div class="connect-row">
					<span>${t("Channels")}</span>
					<input type="text" name="channels" value=${this.state.channels} disabled=${disabled}/>
				</div>

				${this.props.auth !== "disabled" ? html`
					<h3>${t("Authentication")}</h3>
					<label>
						<input type="radio" name="authMode" value="none" checked=${this.state.authMode === "none"} disabled=${disabled}/>
						${t("No authentication")}
					</label>
					<label>
						<input type="radio" name="authMode" value="sasl" checked=${this.state.authMode === "sasl"} disabled=${disabled}/>
						${t("Username + password (SASL PLAIN)")}
					</label>
					${saslFields}
				` : null}

				${agreement}

				<button disabled=${disabled}>${t("Connect")}</button>

				${status}
			</form>
		`;
	}

	componentDidMount() {
		if (this.nickInput.current) {
			this.nickInput.current.focus();
		}
	}

	render() {
		if (this.props.connect) {
			return this.renderPublic();
		}

		let disabled = this.props.connecting;

		let serverURL = null;
		if (!this.props.params || !this.props.params.url) {
			serverURL = html`
				<label>
					${t("Server URL:")}<br/>
					<input
						type="text"
						name="url"
						value=${this.state.url}
						disabled=${disabled}
						inputmode="url"
					/>
				</label>
				<br/><br/>
			`;
		}

		let status = null;
		if (this.props.connecting) {
			status = html`
				<p>${t("Connecting...")}</p>
			`;
		} else if (this.props.error) {
			status = html`
				<p class="error-text">${linkify(this.props.error)}</p>
			`;
		}

		let auth = null;
		if (this.props.auth !== "disabled" && this.props.auth !== "external" && this.props.auth !== "oauth2") {
			auth = html`
				<label>
					${t("Password:")}<br/>
					<${PasswordInput}
						name="password"
						value=${this.state.password}
						disabled=${disabled}
						required=${this.props.auth === "mandatory"}
						placeholder=${this.props.auth !== "mandatory" ? t("(optional)") : ""}
					/>
				</label>
				<br/><br/>
			`;
		}

		let autojoin = null;
		let channels = this.props.params.autojoin || [];
		if (channels.length > 0) {
			autojoin = html`
				<label>
					<input
						type="checkbox"
						name="autojoin"
						checked=${this.state.autojoin}
					/>
					${channels.length > 1
						? tx("Auto-join channels {channels}", { channels: html`<strong>${channels.join(", ")}</strong>` })
						: tx("Auto-join channel {channels}", { channels: html`<strong>${channels.join(", ")}</strong>` })}
				</label>
				<br/><br/>
			`;
		}

		return html`
			<form onInput=${this.handleInput} onSubmit=${this.handleSubmit}>
				<h2>${this.defaultTitle()}</h2>

				<label>
					${t("Nickname:")}<br/>
					<input
						type="username"
						name="nick"
						value=${this.state.nick}
						disabled=${disabled}
						ref=${this.nickInput}
						required
						autofocus
					/>
				</label>
				<br/><br/>

				${auth}

				${autojoin}

				<label>
					<input
						type="checkbox"
						name="rememberMe"
						checked=${this.state.rememberMe}
						disabled=${disabled}
					/>
					${t("Remember me")}
				</label>
				<br/><br/>

				<details>
					<summary role="button">${t("Advanced options")}</summary>

					<br/>

					${serverURL}

					<label>
						${t("Username:")}<br/>
						<input
							type="username"
							name="username"
							value=${this.state.username}
							disabled=${disabled}
							placeholder=${t("Same as nickname")}
						/>
					</label>
					<br/><br/>

					<label>
						${t("Real name:")}<br/>
						<input
							type="text"
							name="realname"
							value=${this.state.realname}
							disabled=${disabled}
							placeholder=${t("Same as nickname")}
						/>
					</label>
					<br/><br/>

					<label>
						${t("Server password:")}<br/>
						<${PasswordInput}
							name="pass"
							value=${this.state.pass}
							disabled=${disabled}
							placeholder=${t("None")}
						/>
					</label>
					<br/><br/>
				</details>

				<br/>
				<button disabled=${disabled}>${t("Connect")}</button>

				${status}
			</form>
		`;
	}
}

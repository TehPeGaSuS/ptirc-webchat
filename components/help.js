import { html } from "../lib/index.js";
import { keybindings } from "../keybindings.js";
import commands from "../commands.js";
import { t, tx } from "../lib/i18n.js";

function KeyBindingsHelp() {
	let l = keybindings.map((binding) => {
		let keys = [];
		if (binding.ctrlKey) {
			keys.push("Ctrl");
		}
		if (binding.altKey) {
			keys.push("Alt");
		}
		keys.push(binding.key);

		keys = keys.map((name, i) => {
			return html`
				${i > 0 ? "+" : null}
				<kbd>${name}</kbd>
			`;
		});

		return html`
			<dt>${keys}</dt>
			<dd>${t(binding.description)}</dd>
		`;
	});

	l.push(html`
		<dt><kbd>Tab</kbd></dt>
		<dd>${t("Automatically complete nickname or channel")}</dd>
	`);

	if (!window.matchMedia("(pointer: none)").matches) {
		l.push(html`
			<dt><strong>${t("Middle mouse click")}</strong></dt>
			<dd>${t("Close buffer")}</dd>
		`);
	}

	return html`<dl>${l}</dl>`;
}

function CommandsHelp() {
	// Aliases are listed with their command, not on their own.
	let aliases = new Map();
	for (let cmd of commands.values()) {
		if (cmd.alias) {
			aliases.set(cmd.alias, [...(aliases.get(cmd.alias) || []), "/" + cmd.name]);
		}
	}
	let names = [...commands.keys()].filter((name) => !commands.get(name).alias).sort();
	let l = names.map((name) => {
		let cmd = commands.get(name);
		let also = aliases.get(name);

		let usage = [html`<strong>/${name}</strong>`];
		if (cmd.usage) {
			usage.push(" " + t(cmd.usage));
		}

		return html`
			<dt><code>${usage}</code></dt>
			<dd>${t(cmd.description)}${also ? " " + t("(also {commands})", { commands: also.join(", ") }) : ""}</dd>
		`;
	});

	return html`<dl>${l}</dl>`;
}

export default function Help({ branding }) {
	let source = (branding && branding.source) || "https://github.com/TehPeGaSuS/cirrus";
	return html`
		<h3>${t("About")}</h3>
		<p>
			${branding && branding.name ? tx("{name} runs ", { name: html`<strong>${branding.name}</strong>` }) : null}${tx("{cirrus}, a fork of {gamja}, licensed under {license}.", {
				cirrus: html`<strong>Cirrus</strong>`,
				gamja: html`<a href="https://codeberg.org/emersion/gamja" target="_blank" rel="noreferrer">gamja</a>`,
				license: html`<a href="https://www.gnu.org/licenses/agpl-3.0.en.html" target="_blank" rel="noreferrer">AGPLv3</a>`,
			})}${" "}${tx("Source code is available {link}.", { link: html`<a href=${source} target="_blank" rel="noreferrer">${t("on GitHub")}</a>` })}
		</p>

		<h3>${t("Key bindings")}</h3>
		<${KeyBindingsHelp}/>

		<h3>${t("Commands")}</h3>
		<${CommandsHelp}/>
	`;
}

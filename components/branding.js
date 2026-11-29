import { html } from "../lib/index.js";

// Network branding from config.json "branding": name, logo (+ logoDark),
// favicon, accent colour, source link. Everything optional.

export function applyBranding(branding) {
	if (!branding) {
		return;
	}
	if (typeof branding.name === "string") {
		document.title = branding.name;
	}
	if (typeof branding.favicon === "string") {
		for (let link of document.querySelectorAll("link[rel~='icon']")) {
			link.remove();
		}
		let link = document.createElement("link");
		link.rel = "icon";
		link.href = branding.favicon;
		document.head.appendChild(link);
	}
	if (typeof branding.accent === "string") {
		let root = document.documentElement.style;
		root.setProperty("--cloud-accent", branding.accent);
		root.setProperty("--brand-accent", branding.accent);
		document.documentElement.setAttribute("data-brand-accent", "");
	}
}

export function Logo({ branding, className }) {
	if (!branding || typeof branding.logo !== "string") {
		return null;
	}
	let alt = branding.name || "";
	let img = html`<img src=${branding.logo} alt=${alt}/>`;
	if (typeof branding.logoDark === "string") {
		img = html`
			<picture>
				<source srcset=${branding.logoDark} media="(prefers-color-scheme: dark)"/>
				${img}
			</picture>
		`;
	}
	if (typeof branding.url === "string") {
		img = html`<a href=${branding.url} target="_blank" rel="noopener">${img}</a>`;
	}
	return html`<div class="brand-logo ${className || ""}">${img}</div>`;
}

import { html } from "../lib/index.js";
import * as irc from "../lib/irc.js";
import formatMessage from "../lib/format.js";
import { formatDateTime } from "../lib/datefmt.js";
import { t } from "../lib/i18n.js";
import Avatar from "./avatar.js";

// Card for a WHOIS the user asked for (menu or /whois). The same replies
// still go to the server tab as lines; this collects them in one place.

function duration(s) {
	let d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
	return [d && d + "d", (d || h) && h + "h", m + "m", !d && !h && (s % 60) + "s"].filter(Boolean).join(" ");
}

// Replies whose readable text is the last param (UnrealIRCd puts codes in
// the middle ones).
const LAST_PARAM = new Set([irc.RPL_WHOISCOUNTRY, irc.RPL_WHOISGATEWAY, irc.RPL_WHOISASN]);
// Shown as "<nick> <text>" facts.
const FACTS = new Set([
	irc.RPL_WHOISOPERATOR, irc.RPL_WHOISREGNICK, irc.RPL_WHOISSPECIAL, irc.RPL_WHOISBOT,
	irc.RPL_WHOISCERTFP, irc.RPL_WHOISHOST, irc.RPL_WHOISMODES, irc.RPL_WHOISSECURE,
	irc.RPL_WHOISACTUALLY, ...LAST_PARAM,
]);

function parse(replies) {
	let w = { channels: [], facts: [] };
	for (let msg of replies) {
		let p = msg.params;
		switch (msg.command) {
		case irc.RPL_WHOISUSER:
			w.nick = p[1];
			w.user = p[2];
			w.host = p[3];
			w.realname = p[5];
			break;
		case irc.RPL_WHOISSERVER:
			w.server = p[2];
			w.serverInfo = p[3];
			break;
		case irc.RPL_WHOISIDLE:
			w.idle = parseInt(p[2], 10);
			w.signon = parseInt(p[3], 10);
			break;
		case irc.RPL_WHOISCHANNELS:
			w.channels.push(...p[2].trim().split(/\s+/).filter(Boolean));
			break;
		case irc.RPL_WHOISACCOUNT:
			w.account = p[2];
			break;
		case irc.RPL_AWAY:
			w.away = p[2] || "";
			break;
		default:
			if (FACTS.has(msg.command)) {
				w.facts.push(LAST_PARAM.has(msg.command) ? p[p.length - 1] : p.slice(2).join(" "));
			}
		}
	}
	return w;
}

export default function WhoisCard({ nick, user, replies, notFound, memberships, onChannelClick, onJoin, onMessage }) {
	let w = parse(replies || []);
	let who = w.nick || nick;

	// Channels grouped by the highest rank the user has in each.
	let ranks = [
		["~", t("Owner in")], ["&", t("Admin in")], ["@", t("Operator in")],
		["%", t("Halfop in")], ["+", t("Voice in")],
	];
	let prefixes = (memberships || []).map((m) => m.prefix).join("") || "~&@%+";
	let groups = new Map();
	for (let c of w.channels) {
		let i = 0;
		while (i < c.length && prefixes.includes(c[i])) {
			i++;
		}
		let top = i ? c[0] : "";
		let label = (ranks.find(([s]) => s === top) || [])[1] || (top ? t("{mode} in", { mode: top }) : t("Member of"));
		if (!groups.has(label)) {
			groups.set(label, []);
		}
		groups.get(label).push(c.slice(i));
	}
	let order = [...ranks.map(([, l]) => l), t("Member of")];
	let sorted = [...groups].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99));

	if (notFound && !w.user) {
		return html`<div class="whois-card"><p>${t("No such nick: {nick}", { nick })}</p></div>`;
	}

	let section = (title, body) => html`<section><h4>${title}</h4><div>${body}</div></section>`;
	return html`
		<div class="whois-card">
			<div class="whois-head">
				<${Avatar} nick=${who} user=${{ ...(user || {}), username: w.user, realname: w.realname }}/>
				<strong>${who}</strong>
			</div>
			${w.realname || w.account ? section(t("Name"), html`
				${formatMessage(w.realname || who, onChannelClick)}
				${w.account ? html` <span class="whois-muted">${t("(logged in as {account})", { account: w.account })}</span>` : null}
			`) : null}
			${w.user ? section(t("User mask"), `${w.user}@${w.host}`) : null}
			${w.server ? section(t("Server"), html`${w.server}${w.serverInfo ? html` <span class="whois-muted">(${w.serverInfo})</span>` : null}`) : null}
			${w.away !== undefined ? section(t("Away"), w.away ? formatMessage(w.away, onChannelClick) : t("No reason given")) : null}
			${w.facts.length ? html`
				<section class="whois-facts">
					${w.facts.map((f) => html`<p>${who} ${formatMessage(f, onChannelClick)}</p>`)}
				</section>
			` : null}
			${sorted.map(([label, chans]) => section(label, html`
				<ul class="whois-channels">
					${chans.map((c) => html`<li><a href="#" onClick=${(e) => {
						e.preventDefault(); onJoin(c); 
					}}>${c}</a></li>`)}
				</ul>
			`))}
			${w.idle >= 0 ? section(t("Idle"), html`
				${duration(w.idle)}
				${w.signon > 0 ? html` <span class="whois-muted">· ${t("connected since {date}", { date: formatDateTime(new Date(w.signon * 1000)) })}</span>` : null}
			`) : null}
			<div class="whois-actions">
				<button type="button" onClick=${onMessage}>${t("Send message")}</button>
			</div>
		</div>
	`;
}

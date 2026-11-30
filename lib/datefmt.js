// Dates in day-first order (30/11/2026 23:21:43), following the 24-hour
// clock setting, instead of the browser locale's toLocaleString().
let clock24 = true;

export function setClock24(on) {
	clock24 = on;
}

const pad = (n) => n.toString().padStart(2, "0");

export function formatDay(date) {
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatTime(date) {
	let h = date.getHours();
	let suffix = "";
	if (!clock24) {
		suffix = h < 12 ? " AM" : " PM";
		h = h % 12 || 12;
	}
	let hh = clock24 ? pad(h) : h.toString();
	return `${hh}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${suffix}`;
}

export function formatDateTime(date) {
	return `${formatDay(date)} ${formatTime(date)}`;
}

// From an IRC unix timestamp (string or number); "" when missing.
export function formatTimestamp(ts) {
	let n = parseInt(ts, 10);
	return n ? formatDateTime(new Date(n * 1000)) : "";
}

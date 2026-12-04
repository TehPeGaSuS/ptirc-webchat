import { html, Component, createRef } from "../lib/index.js";
import { t } from "../lib/i18n.js";

// Find in the open buffer (ZoiteChat's Ctrl+F): searches the lines
// currently loaded, newest first. Matches are painted with the CSS Custom
// Highlight API, so the message DOM is never touched; browsers without it
// still get the jump-to-line and the counter.
const HAS_HIGHLIGHTS = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined";

function clearHighlights() {
	if (HAS_HIGHLIGHTS) {
		CSS.highlights.delete("search-hit");
		CSS.highlights.delete("search-current");
	}
}

// Ranges of every match of query inside the loaded lines, oldest first.
function findRanges(query) {
	let log = document.querySelector("#buffer .logline-list");
	if (!log || !query) {
		return [];
	}
	let needle = query.toLocaleLowerCase();
	let ranges = [];
	for (let line of log.querySelectorAll(".logline")) {
		let walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, {
			// skip timestamps, avatar letters and other chrome
			acceptNode: (node) => node.parentElement.closest(".timestamp, .avatar, .nick-caret")
				? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
		});
		let node;
		while ((node = walker.nextNode())) {
			let hay = node.data.toLocaleLowerCase();
			let i = hay.indexOf(needle);
			while (i >= 0) {
				let range = new Range();
				range.setStart(node, i);
				range.setEnd(node, i + needle.length);
				ranges.push(range);
				i = hay.indexOf(needle, i + needle.length);
			}
		}
	}
	return ranges;
}

export default class SearchBar extends Component {
	input = createRef();
	state = { query: "", count: 0, index: -1 };
	ranges = [];

	constructor(props) {
		super(props);
		this.handleInput = this.handleInput.bind(this);
		this.handleKeyDown = this.handleKeyDown.bind(this);
	}

	componentDidMount() {
		this.focus();
	}

	componentWillUnmount() {
		clearHighlights();
	}

	focus() {
		let input = this.input.current;
		if (input) {
			input.focus();
			input.select();
		}
	}

	// step: 0 = jump to the newest match, -1 = older, +1 = newer
	run(query, step) {
		let previous = this.ranges[this.state.index];
		this.ranges = findRanges(query);
		let n = this.ranges.length;
		let index = -1;
		if (n > 0) {
			index = n - 1;
			if (step !== 0 && previous) {
				// find where the current match is now (new lines may have come in)
				let at = this.ranges.findIndex((r) => r.startContainer === previous.startContainer && r.startOffset === previous.startOffset);
				if (at >= 0) {
					index = (at + step + n) % n;
				}
			}
		}
		this.paint(index);
		this.setState({ query, count: n, index });
	}

	paint(index) {
		let current = this.ranges[index];
		if (HAS_HIGHLIGHTS) {
			CSS.highlights.set("search-hit", new Highlight(...this.ranges.filter((r) => r !== current)));
			if (current) {
				CSS.highlights.set("search-current", new Highlight(current));
			} else {
				CSS.highlights.delete("search-current");
			}
		}
		if (current) {
			let line = current.startContainer.parentElement.closest(".logline");
			if (line) {
				line.scrollIntoView({ block: "center" });
			}
		}
	}

	handleInput(event) {
		this.run(event.target.value, 0);
	}

	handleKeyDown(event) {
		if (event.key === "Escape") {
			event.preventDefault();
			this.props.onClose();
		} else if (event.key === "Enter") {
			event.preventDefault();
			// Enter goes back in time, like ZoiteChat; Shift+Enter forward
			this.run(this.state.query, event.shiftKey ? 1 : -1);
		}
	}

	render() {
		let { query, count, index } = this.state;
		let status = "";
		if (query) {
			status = count === 0 ? t("No matches") : t("{i} of {n}", { i: index + 1, n: count });
		}
		return html`
			<div class="search-bar" role="search">
				<input
					ref=${this.input}
					type="search"
					placeholder=${t("Search this buffer")}
					aria-label=${t("Search this buffer")}
					value=${query}
					onInput=${this.handleInput}
					onKeyDown=${this.handleKeyDown}
				/>
				<span class="search-status" aria-live="polite">${status}</span>
				<button type="button" title=${t("Older match (Enter)")} disabled=${count === 0} onClick=${() => this.run(query, -1)}>↑</button>
				<button type="button" title=${t("Newer match (Shift+Enter)")} disabled=${count === 0} onClick=${() => this.run(query, 1)}>↓</button>
				<button type="button" title=${t("Close (Esc)")} onClick=${this.props.onClose}>×</button>
			</div>
		`;
	}
}

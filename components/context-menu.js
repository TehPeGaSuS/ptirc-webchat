import { html, Component, createRef } from "../lib/index.js";

// A floating menu at the pointer, for right-clicks (and long-presses on
// touch screens that report them as contextmenu). Items are
// [key, label, danger?] or null for a separator.
export default class ContextMenu extends Component {
	ref = createRef();
	state = { left: 0, top: 0, ready: false };

	constructor(props) {
		super(props);
		this.handleDocumentEvent = this.handleDocumentEvent.bind(this);
		this.handleKeyDown = this.handleKeyDown.bind(this);
		this.handleClose = () => this.props.onClose();
	}

	componentDidMount() {
		this.place();
		// Next tick, so the event that opened the menu doesn't close it.
		this.timer = setTimeout(() => {
			document.addEventListener("mousedown", this.handleDocumentEvent);
			document.addEventListener("touchstart", this.handleDocumentEvent);
			document.addEventListener("contextmenu", this.handleDocumentEvent);
		}, 0);
		document.addEventListener("keydown", this.handleKeyDown);
		window.addEventListener("blur", this.handleClose);
		window.addEventListener("resize", this.handleClose);
		document.addEventListener("scroll", this.handleClose, true);
	}

	componentDidUpdate(prevProps) {
		if (prevProps.x !== this.props.x || prevProps.y !== this.props.y || prevProps.items !== this.props.items) {
			this.place();
		}
	}

	componentWillUnmount() {
		clearTimeout(this.timer);
		document.removeEventListener("mousedown", this.handleDocumentEvent);
		document.removeEventListener("touchstart", this.handleDocumentEvent);
		document.removeEventListener("contextmenu", this.handleDocumentEvent);
		document.removeEventListener("keydown", this.handleKeyDown);
		window.removeEventListener("blur", this.handleClose);
		window.removeEventListener("resize", this.handleClose);
		document.removeEventListener("scroll", this.handleClose, true);
	}

	// Keep the whole menu on screen: flip left/up near the edges.
	place() {
		let el = this.ref.current;
		if (!el) {
			return;
		}
		let { width, height } = el.getBoundingClientRect();
		let vw = window.innerWidth, vh = window.innerHeight;
		let left = this.props.x, top = this.props.y;
		if (left + width > vw - 4) {
			left = Math.max(4, left - width);
		}
		if (top + height > vh - 4) {
			top = Math.max(4, vh - height - 4);
		}
		this.setState({ left, top, ready: true }, () => {
			let first = el.querySelector("button");
			if (first) {
				first.focus({ preventScroll: true });
			}
		});
	}

	handleDocumentEvent(event) {
		if (!this.ref.current || !this.ref.current.contains(event.target)) {
			this.props.onClose();
		}
	}

	handleKeyDown(event) {
		if (event.key === "Escape") {
			event.preventDefault();
			this.props.onClose();
			return;
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
			return;
		}
		event.preventDefault();
		let buttons = Array.from(this.ref.current.querySelectorAll("button"));
		let i = buttons.indexOf(document.activeElement);
		i = event.key === "ArrowDown" ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
		buttons[i].focus();
	}

	render() {
		let style = `left: ${this.state.left}px; top: ${this.state.top}px;${this.state.ready ? "" : " visibility: hidden;"}`;
		return html`
			<div class="context-menu" role="menu" ref=${this.ref} style=${style}>
				${this.props.title ? html`<div class="context-menu-title">${this.props.title}</div>` : null}
				${this.props.items.map((item, i) => item ? html`
					<button
						type="button"
						role="menuitem"
						key=${item[0]}
						class=${item[2] ? "danger" : ""}
						onClick=${(event) => {
							event.preventDefault();
							this.props.onClose();
							this.props.onSelect(item[0]);
						}}
					>${item[1]}</button>
				` : html`<hr key=${"sep" + i}/>`)}
			</div>
		`;
	}
}

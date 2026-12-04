import { html, Component, createRef } from "../lib/index.js";
import { t } from "../lib/i18n.js";

// Sidebar radio player (config.json "radio"), inspired by
// ItsOnlyBinary/kiwiirc-plugin-radio (Apache-2.0) plus a now-playing title.
//
// "radio": {
//   "volume": 0.5,
//   "stations": [{
//     "name": "OneFM",
//     "source": "https://radio.example.org/live.mp3",
//     "nowPlaying": "https://radio.example.org/status-json.xsl",  // optional
//     "channels": ["#Radio"]                                       // optional
//   }]
// }
//
// nowPlaying: Icecast status-json.xsl (icestats.source[].title, matched to
// the stream's mount), or any JSON with a "title"/"now_playing" string,
// or a plain-text URL. Polled every 15 s while the sidebar is shown.

const POLL_MS = 15000;

// Icons take currentColor, so they follow the theme.
const svg = (body) => html`
	<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>
`;
const playIcon = svg(html`<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>`);
const stopIcon = svg(html`<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/>`);
const speakerBody = html`<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/>`;
const volumeIcon = svg(html`${speakerBody}<path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18.5 6.5a8 8 0 0 1 0 11"/>`);
const mutedIcon = svg(html`${speakerBody}<path d="M16 9.5l5 5M21 9.5l-5 5"/>`);
const VOLUME_KEY = "ptirc_radio_volume";
const STATION_KEY = "ptirc_radio_station";

function extractTitle(data, source) {
	if (typeof data === "string") {
		return data.trim();
	}
	if (!data || typeof data !== "object") {
		return null;
	}
	if (data.icestats) {
		let sources = data.icestats.source;
		if (!Array.isArray(sources)) {
			sources = sources ? [sources] : [];
		}
		let mount = null;
		try {
			mount = new URL(source, window.location.href).pathname;
		} catch {
			// ignore
		}
		let match = sources.find((s) => s.listenurl && mount && s.listenurl.endsWith(mount)) || sources[0];
		if (!match) {
			return null;
		}
		return match.title || (match.artist ? match.artist + " — " + (match.title || "") : null) || match.server_name || null;
	}
	if (typeof data.title === "string") {
		return data.artist ? data.artist + " — " + data.title : data.title;
	}
	if (typeof data.now_playing === "string") {
		return data.now_playing;
	}
	if (data.now_playing && data.now_playing.song) { // AzuraCast
		return data.now_playing.song.text || null;
	}
	return null;
}

export default class Radio extends Component {
	audio = createRef();
	root = createRef();
	titleBox = createRef();
	titleText = createRef();
	pollTimer = null;

	constructor(props) {
		super(props);
		let stations = props.config.stations || [];
		let saved = localStorage.getItem(STATION_KEY);
		let index = Math.max(0, stations.findIndex((s) => s.name === saved));
		let volume = parseFloat(localStorage.getItem(VOLUME_KEY));
		if (isNaN(volume)) {
			volume = typeof props.config.volume === "number" ? props.config.volume : 0.5;
		}
		this.state = { index, playing: false, volume, muted: false, title: null, error: false };
		this.toggleMute = this.toggleMute.bind(this);
		this.togglePlay = this.togglePlay.bind(this);
		this.handleVolume = this.handleVolume.bind(this);
		this.handleStation = this.handleStation.bind(this);
	}

	get station() {
		return (this.props.config.stations || [])[this.state.index];
	}

	componentDidMount() {
		if (this.audio.current) {
			this.audio.current.volume = this.state.volume;
		}
		this.poll();
		// The sidebar can change width (phone drawer, window resize).
		this.resizeObserver = new ResizeObserver(() => this.updateMarquee());
		if (this.root.current) {
			this.resizeObserver.observe(this.root.current);
		}
		this.updateMarquee();
	}

	componentDidUpdate() {
		this.updateMarquee();
	}

	// Long titles scroll back and forth (car-radio style) instead of being
	// cut with an ellipsis; reduced-motion users keep the ellipsis (CSS).
	updateMarquee() {
		let box = this.titleBox.current;
		let text = this.titleText.current;
		if (!box || !text) {
			return;
		}
		let overflow = text.scrollWidth - box.clientWidth;
		if (overflow > 2) {
			box.style.setProperty("--marquee-shift", `-${overflow}px`);
			// Each scroll takes 35% of the cycle (see CSS keyframes); ~40 px/s.
			box.style.setProperty("--marquee-time", `${Math.max(6, overflow / 40 / 0.35)}s`);
			box.classList.add("marquee");
		} else {
			box.classList.remove("marquee");
		}
	}

	componentWillUnmount() {
		this.resizeObserver.disconnect();
		clearTimeout(this.pollTimer);
		if (this.audio.current) {
			this.audio.current.pause();
		}
	}

	async poll() {
		clearTimeout(this.pollTimer);
		let station = this.station;
		if (!station || !station.nowPlaying) {
			return;
		}
		try {
			let resp = await fetch(station.nowPlaying, { cache: "no-store" });
			let type = resp.headers.get("content-type") || "";
			let data = type.includes("json") ? await resp.json() : await resp.text();
			if (station === this.station) {
				this.setState({ title: extractTitle(data, station.source) });
			}
		} catch (err) {
			console.warn("Radio now-playing fetch failed:", err);
		}
		this.pollTimer = setTimeout(() => this.poll(), POLL_MS);
	}

	togglePlay() {
		let audio = this.audio.current;
		let station = this.station;
		if (!audio || !station) {
			return;
		}
		if (this.state.playing) {
			audio.pause();
			// Drop the connection instead of buffering a live stream forever.
			audio.removeAttribute("src");
			audio.load();
			this.setState({ playing: false });
			return;
		}
		audio.src = station.source;
		audio.volume = this.state.volume;
		audio.play().then(() => {
			this.setState({ playing: true, error: false });
		}).catch((err) => {
			console.warn("Radio playback failed:", err);
			this.setState({ playing: false, error: true });
		});
		if ("mediaSession" in navigator) {
			navigator.mediaSession.metadata = new window.MediaMetadata({
				title: this.state.title || station.name,
				artist: station.name,
			});
		}
	}

	toggleMute() {
		let muted = !this.state.muted;
		if (this.audio.current) {
			this.audio.current.muted = muted;
		}
		this.setState({ muted });
	}

	handleVolume(event) {
		let volume = parseFloat(event.target.value);
		if (this.audio.current) {
			this.audio.current.volume = volume;
		}
		localStorage.setItem(VOLUME_KEY, String(volume));
		this.setState({ volume });
	}

	handleStation(event) {
		let index = parseInt(event.target.value, 10);
		let wasPlaying = this.state.playing;
		if (wasPlaying) {
			this.togglePlay();
		}
		localStorage.setItem(STATION_KEY, this.props.config.stations[index].name);
		this.setState({ index, title: null }, () => {
			this.poll();
			if (wasPlaying) {
				this.togglePlay();
			}
		});
	}

	render() {
		let stations = this.props.config.stations || [];
		let station = this.station;
		if (!station) {
			return null;
		}

		let name;
		if (stations.length > 1) {
			name = html`
				<select class="radio-station" value=${this.state.index} onChange=${this.handleStation} aria-label=${t("Station")}>
					${stations.map((s, i) => html`<option value=${i}>${s.name}</option>`)}
				</select>
			`;
		} else {
			name = html`<strong class="radio-station">${station.name}</strong>`;
		}

		let channels = null;
		if (Array.isArray(station.channels) && station.channels.length > 0 && this.props.onChannelClick) {
			channels = station.channels.map((ch) => html`
				<a href="#" class="radio-channel" onClick=${(ev) => {
					ev.preventDefault(); this.props.onChannelClick(ch); 
				}}>${ch}</a>
			`);
		}

		let title = this.state.error ? t("Playback failed") : this.state.title;

		return html`
			<div class="radio ${this.state.playing ? "playing" : ""}" ref=${this.root}>
				<div class="radio-info" title=${title || station.name}>
					${name}
					${title ? html`<div class="radio-title" ref=${this.titleBox}><span ref=${this.titleText}>${title}</span></div>` : null}
				</div>
				<div class="radio-controls">
					<button type="button" class="radio-play" onClick=${this.togglePlay} aria-label=${this.state.playing ? t("Stop") : t("Play")}>
						${this.state.playing ? stopIcon : playIcon}
					</button>
					<button type="button" class="radio-mute" onClick=${this.toggleMute} aria-label=${this.state.muted ? t("Unmute radio") : t("Mute radio")} title=${this.state.muted ? t("Unmute radio") : t("Mute radio")}>
						${this.state.muted || this.state.volume === 0 ? mutedIcon : volumeIcon}
					</button>
					<input type="range" min="0" max="1" step="0.05" value=${this.state.volume} onInput=${this.handleVolume} aria-label=${t("Volume")}/>
					${channels}
				</div>
				<audio ref=${this.audio} preload="none"></audio>
			</div>
		`;
	}
}

import { html, render } from "./lib/index.js";
import App from "./components/app.js";
import { initLanguage } from "./lib/i18n.js";

initLanguage(null);

render(html`<${App}/>`, document.body);

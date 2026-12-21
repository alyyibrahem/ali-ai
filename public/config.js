// Point the UI at the Worker. Empty string = same origin, which is what you get
// when the UI is served by the Worker itself. On Cloudflare Pages, set this to
// the Worker URL, e.g. window.API_BASE = 'https://ali-ai.<account>.workers.dev';
window.API_BASE = '';
window.ALI_UID = 'ali';

// Registers the offline service worker (../sw.js, relative to this module so the site
// works under a GitHub Pages sub-path). Secure contexts only: https or localhost.
const host = location.hostname;
const secure = location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

if ('serviceWorker' in navigator && secure) {
  const register = () => {
    navigator.serviceWorker
      .register(new URL('../sw.js', import.meta.url), { scope: new URL('../', import.meta.url).pathname })
      .catch(() => { /* offline support is optional; stay quiet */ });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

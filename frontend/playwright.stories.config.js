import base from './playwright.ajustes.config.js';
export default { ...base, testMatch: 'stories.spec.js', webServer: { ...base.webServer, command: `"${process.execPath}" node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5182 --strictPort` } };

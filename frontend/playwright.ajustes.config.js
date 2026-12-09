import base from './playwright.relatorios.config.js';
import {fileURLToPath} from 'node:url';
export default {...base,testMatch:['ajustes-cadastro-recall-impressao.spec.js','ficha-cliente-renovada.spec.js'],webServer:{...base.webServer,command:'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5182 --strictPort',cwd:fileURLToPath(new URL('.',import.meta.url))}};

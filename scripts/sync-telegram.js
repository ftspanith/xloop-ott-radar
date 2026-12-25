import { config, validateConfig } from '../src/config.js';
import { createBot, syncCommandMenus } from '../src/bot.js';
import { configureDnsOrder } from '../src/http-helpers.js';

configureDnsOrder();
validateConfig({ requireBotToken: true });

const bot = createBot();
const result = await syncCommandMenus(bot);
console.log(JSON.stringify({ ok: true, ...result }, null, 2));

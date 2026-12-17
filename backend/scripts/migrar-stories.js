require('dotenv').config({ path: require('node:path').resolve(__dirname, '../.env') });
const { pool } = require('../src/db/database');
const { criarEstruturaStories } = require('../src/servicos/storiesBanco');
async function executar() {
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await criarEstruturaStories(client);
    await client.query('COMMIT');
    console.log('Agendador de stories preparado e pausado por padrão.');
  } catch (erro) { if (client) await client.query('ROLLBACK'); throw erro; }
  finally { client?.release(); await pool.end(); }
}
executar().catch(erro => { console.error(erro.message); process.exitCode = 1; });

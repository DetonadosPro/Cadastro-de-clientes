// Migração aditiva. Executar com DATABASE_URL do ambiente desejado.
require('dotenv').config();
const { Pool } = require('pg');
const { criarEstruturaCreditos } = require('../src/utils/creditosFonada');
async function executar() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await criarEstruturaCreditos(client);
    await client.query('COMMIT');
    console.log('Estrutura de saldo em reais preparada.');
  } catch (erro) {
    await client.query('ROLLBACK');
    throw erro;
  } finally { client.release(); await pool.end(); }
}
executar().catch(erro => { console.error(erro.message); process.exitCode = 1; });

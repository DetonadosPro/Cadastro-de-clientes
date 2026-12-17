import React, { useRef, useState } from 'react';
import { api } from '../api.js';
import { AvisoInline } from '../components/Interface.jsx';
import { CampoSenha } from '../components/Acesso.jsx';
import './administracao.css';
import './stories.css';

export default function Stories() {
  const [senha, setSenha] = useState('');
  const [autorizado, setAutorizado] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [erro, setErro] = useState('');
  const ocupado = useRef(false);

  async function liberar(evento) {
    evento.preventDefault();
    if (ocupado.current) return;
    ocupado.current = true;
    setVerificando(true);
    setErro('');
    try {
      const resposta = await api.usuarios.verificarSenha(senha);
      if (!resposta.ok) throw new Error('Não foi possível autorizar o acesso. Tente novamente.');
      setAutorizado(true);
    } catch (falha) {
      setErro(falha.message);
    } finally {
      setSenha('');
      setVerificando(false);
      ocupado.current = false;
    }
  }

  return <div className="admin-workspace stories-workspace">
    <header className="admin-header"><div><h1>Agendar stories</h1><p>Organize as publicações do Pombo-Correio no Instagram e no Facebook.</p></div></header>
    <section className="admin-card stories-card" aria-label="Acesso ao agendador de stories">
      {autorizado ? <>
        <h2>Prepare os próximos stories</h2>
        <p>O agendamento é feito no Meta Business Suite. Entre com a conta que administra as redes do Pombo-Correio.</p>
        <ol className="stories-passos">
          <li>Selecione a Página do Pombo-Correio e confira o Instagram conectado.</li>
          <li>Escolha criar um story e envie sua imagem ou vídeo.</li>
          <li>Marque Instagram, Facebook ou ambos e escolha a data e o horário.</li>
          <li>Confirme o agendamento e confira as publicações no calendário.</li>
        </ol>
        <div className="stories-acoes"><a className="btn" href="https://business.facebook.com/latest/planner" target="_blank" rel="noopener noreferrer" onClick={() => setAutorizado(false)}>Abrir agendador da Meta ↗</a><button className="btn secundario" type="button" onClick={() => setAutorizado(false)}>Fechar acesso</button></div>
        <p className="admin-muted">Abre em outra aba. Para usar este atalho novamente, informe a senha mestra.</p>
      </> : <form className="acesso-form" onSubmit={liberar}>
        <h2>Acesso com senha mestra</h2>
        <p>Informe a senha mestra para abrir o agendador.</p>
        <CampoSenha id="stories-senha-mestra" label="Senha mestra" value={senha} onChange={evento => { setSenha(evento.target.value); setErro(''); }} disabled={verificando} autoComplete="off" autoFocus />
        {erro && <AvisoInline titulo="Não foi possível liberar o acesso">{erro}</AvisoInline>}
        <button className="btn" type="submit" disabled={verificando || !senha} aria-busy={verificando}>{verificando ? 'Verificando…' : 'Liberar acesso'}</button>
      </form>}
    </section>
    <p className="admin-muted stories-nota">A senha mestra protege o atalho no Pombo-Correio. O acesso às redes e os agendamentos são gerenciados pela sua conta na Meta.</p>
  </div>;
}

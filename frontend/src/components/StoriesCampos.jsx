import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const textoData = valor => valor ? valor.split('-').reverse().join('/') : '';
const dois = n => String(n).padStart(2, '0');

export default function StoriesCampos({ tipo, rotulo, value, onChange, disabled, min }) {
  const data = tipo === 'date';
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState(data ? textoData(value) : value);
  const [mes, setMes] = useState(() => new Date(`${value && data ? value : new Date().toISOString().slice(0, 10)}T12:00:00`));
  const raiz = useRef(null), painel = useRef(null), campo = useRef(null), botao = useRef(null);
  useEffect(() => { setTexto(data ? textoData(value) : value); }, [value, data]);
  useEffect(() => { if (disabled) setAberto(false); }, [disabled]);
  useLayoutEffect(() => {
    if (!aberto) return;
    const posicionar = () => {
      const r = raiz.current.getBoundingClientRect(), p = painel.current;
      p.style.left = `${Math.max(12, Math.min(r.left, innerWidth - p.offsetWidth - 12))}px`;
      p.style.top = `${r.bottom + p.offsetHeight + 8 < innerHeight ? r.bottom + 8 : Math.max(12, r.top - p.offsetHeight - 8)}px`;
    };
    posicionar();
    painel.current.querySelectorAll('[aria-selected="true"]').forEach(item => item.scrollIntoView({ block: 'nearest' }));
    const observador = new ResizeObserver(posicionar); observador.observe(painel.current);
    const fora = e => { if (!raiz.current.contains(e.target) && !painel.current.contains(e.target)) setAberto(false); };
    const tecla = e => { if (e.key === 'Escape') { setAberto(false); botao.current.focus(); } };
    document.addEventListener('pointerdown', fora); document.addEventListener('focusin', fora); document.addEventListener('keydown', tecla);
    window.addEventListener('resize', posicionar); window.addEventListener('scroll', posicionar, true);
    return () => { observador.disconnect(); document.removeEventListener('pointerdown', fora); document.removeEventListener('focusin', fora); document.removeEventListener('keydown', tecla); window.removeEventListener('resize', posicionar); window.removeEventListener('scroll', posicionar, true); };
  }, [aberto]);
  function selecionar(valor, fechar = true) {
    setTexto(data ? textoData(valor) : valor); campo.current.setCustomValidity(''); onChange({ target: { value: valor } });
    if (fechar) { setAberto(false); botao.current.focus(); }
  }
  function digitar(valor) {
    setTexto(valor);
    const iso = data && /^\d{2}\/\d{2}\/\d{4}$/.test(valor) ? valor.split('/').reverse().join('-') : valor;
    const valida = data ? /^\d{4}-\d{2}-\d{2}$/.test(iso) && !isNaN(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso && (!min || iso >= min) : /^([01]\d|2[0-3]):[0-5]\d$/.test(valor);
    campo.current.setCustomValidity(valida ? '' : data ? 'Informe uma data válida (dia/mês/ano).' : 'Informe um horário válido (hora:minuto).');
    if (valida) onChange({ target: { value: iso } });
  }
  const ano = mes.getFullYear(), numeroMes = mes.getMonth();
  const primeiro = new Date(ano, numeroMes, 1).getDay(), dias = new Date(ano, numeroMes + 1, 0).getDate();
  const [hora = '09', minuto = '00'] = (value || '09:00').split(':');
  return <span className={`stories-editor-campo ${data ? 'data' : 'hora'}`} ref={raiz}>
    <input ref={campo} type="text" inputMode="numeric" aria-label={rotulo} required disabled={disabled} placeholder={data ? 'dd/mm/aaaa' : '09:00'} value={texto} onChange={e => digitar(e.target.value)} />
    <button ref={botao} type="button" className="stories-abrir-seletor" disabled={disabled} aria-label={`Escolher ${rotulo.toLowerCase()}`} aria-expanded={aberto} onClick={() => { if (data && value) setMes(new Date(`${value}T12:00:00`)); setAberto(!aberto); }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">{data ? <><rect x="3" y="5" width="18" height="16" rx="4" /><path d="M3 10h18M8 3v4m8-4v4" /></> : <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}</svg>
    </button>
    {aberto && createPortal(<div ref={painel} className="stories-seletor" role="dialog" aria-label={data ? `Calendário ${rotulo}` : `Selecionar ${rotulo.toLowerCase()}`}>
      {data ? <><header><button type="button" aria-label="Mês anterior" onClick={() => setMes(new Date(ano, numeroMes - 1, 1))}>‹</button><strong>{MESES[numeroMes]} {ano}</strong><button type="button" aria-label="Próximo mês" onClick={() => setMes(new Date(ano, numeroMes + 1, 1))}>›</button></header><div className="stories-calendario">{['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d, i) => <small key={`s${i}`}>{d}</small>)}{Array.from({ length: primeiro }, (_, i) => <span key={`v${i}`} />)}{Array.from({ length: dias }, (_, i) => { const iso = `${ano}-${dois(numeroMes + 1)}-${dois(i + 1)}`; return <button type="button" key={iso} disabled={min && iso < min} aria-label={textoData(iso)} aria-pressed={value === iso} onClick={() => selecionar(iso)}>{i + 1}</button>; })}</div></> : <><header><strong>Escolha o horário</strong><span>{hora}:{minuto}</span></header><div className="stories-relogio">{[{ nome: 'Hora', total: 24, atual: hora }, { nome: 'Minuto', total: 60, atual: minuto }].map((coluna, c) => <div key={coluna.nome}><small>{coluna.nome}</small><div role="listbox" aria-label={coluna.nome} onKeyDown={e => { const teclas = ['ArrowDown', 'ArrowUp', 'Home', 'End']; if (!teclas.includes(e.key)) return; e.preventDefault(); const botoes = [...e.currentTarget.querySelectorAll('button')]; const atual = botoes.indexOf(document.activeElement); const proximo = e.key === 'Home' ? 0 : e.key === 'End' ? botoes.length - 1 : Math.max(0, Math.min(botoes.length - 1, atual + (e.key === 'ArrowDown' ? 1 : -1))); botoes[proximo].focus(); botoes[proximo].click(); }}>{Array.from({ length: coluna.total }, (_, i) => <button type="button" role="option" aria-selected={coluna.atual === dois(i)} key={i} onClick={() => selecionar(c === 0 ? `${dois(i)}:${minuto}` : `${hora}:${dois(i)}`, false)}>{dois(i)}</button>)}</div></div>)}</div><button className="stories-seletor-pronto" type="button" onClick={() => { setAberto(false); botao.current.focus(); }}>Pronto</button></>}
    </div>, document.body)}
  </span>;
}

const SB_URL = 'https://yzqankpnwzjtojyvecku.supabase.co';
const SB_KEY = 'sb_publishable_DBa7BZ5DEoe8_1UYwBj2pw_WzYrO-9-';
const BUCKET = 'midias';

/* Storage seguro com fallback em memória para evitar bloqueios de Tracking Prevention */
const memoryStorage = {};
const safeStorage = {
  getItem: k => { try { return window.localStorage.getItem(k); } catch (_) { return memoryStorage[k] ?? null; } },
  setItem: (k, v) => { try { window.localStorage.setItem(k, v); } catch (_) { memoryStorage[k] = String(v); } },
  removeItem: k => { try { window.localStorage.removeItem(k); } catch (_) { delete memoryStorage[k]; } }
};

const sb = supabase.createClient(SB_URL, SB_KEY, {
  auth: { storage: safeStorage, persistSession: true, autoRefreshToken: true }
});

const $ = id => document.getElementById(id);
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const escapeHtml = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hojeISO = () => new Date().toISOString().slice(0, 10);

const CARGOS_QUALIDADE = ['qualidade', 'supervisor', 'coordenador', 'gerente', 'admin'];
const CARGOS_EDITORES = ['editor', ...CARGOS_QUALIDADE];

let N = [], A = [], T = [], FICHAS = [], ALINHAMENTOS_GERAIS = [];
let cur = null, quill = null, agQuill = null, user = null, role = null, modo = 'login', sel = new Set(), size = 17;
let modoEdicaoAberto = false;
let formIniciado = false, fichaAtivaId = null, respostasRascunho = {};
let agEditandoId = null, agFiltroTexto = '', agFiltroDe = '', agFiltroAte = '';
let rascunhoForm = {
  subtitulo: 'Monitoria de Qualidade Operacional • Atendimento 190',
  notaCorte: 85,
  headerCor: '#1e3a5f',
  accentCor: '#1e3a5f',
  itens: []
};

const ehQualidadeOuGestao = () => !!role && CARGOS_QUALIDADE.includes(role);
const podeEditar = () => !!role && CARGOS_EDITORES.includes(role);

function rotuloCargo(r) {
  return ({
    admin: 'Admin', gerente: 'Gerente', coordenador: 'Coordenador',
    supervisor: 'Supervisor', qualidade: 'Qualidade', editor: 'Editor', user: 'Operador'
  })[r] || 'Operador';
}

/* ===== Drawer Mobile ===== */
function toggleDrawerMobile() {
  const open = $('sidebar-drawer').classList.toggle('open');
  $('drawer-backdrop').classList.toggle('hidden', !open);
}
function fecharDrawerMobile() {
  $('sidebar-drawer').classList.remove('open');
  $('drawer-backdrop').classList.add('hidden');
}

/* ===== Otimização de Imagens (WebP leve) ===== */
function comprimirImagem(file, maxLargura = 1280, qualidade = 0.78) {
  return new Promise(resolve => {
    if (!file.type.startsWith('image/') || file.type === 'image/gif') return resolve(file);
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let w = img.width, h = img.height;
      if (w > maxLargura) { h = Math.round(h * (maxLargura / w)); w = maxLargura; }
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      canvas.toBlob(blob => {
        resolve(blob ? new File([blob], (file.name || 'img').replace(/\.\w+$/, '.webp'), { type: 'image/webp' }) : file);
      }, 'image/webp', qualidade);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

async function uploadImagemOtimizada(file, prefixo = 'midia') {
  const otimizado = await comprimirImagem(file);
  const ext = otimizado.name.split('.').pop() || 'webp';
  const nome = `${prefixo}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(nome, otimizado, { contentType: otimizado.type, cacheControl: '3600' });
  if (error) throw new Error(`Erro no Storage "${BUCKET}": ${error.message}`);
  return `${SB_URL}/storage/v1/object/public/${BUCKET}/${nome}`;
}

/* ===== Tema e Fonte ===== */
function setTema(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('tema').innerHTML = dark ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
  safeStorage.setItem('copom_wiki_theme', dark ? 'dark' : 'light');
}
function fonte(d) {
  size = Math.max(15, Math.min(27, size + d));
  document.documentElement.style.setProperty('--read', size + 'px');
  $('tam').textContent = size + ' px';
  $('menos').disabled = size <= 15;
  $('mais').disabled = size >= 27;
}
$('tema').onclick = () => setTema(document.documentElement.dataset.theme !== 'dark');
$('menos').onclick = () => fonte(-1);
$('mais').onclick = () => fonte(1);
setTema(safeStorage.getItem('copom_wiki_theme') === 'dark');
fonte(0);

/* ===== Autenticação e Permissões ===== */
function uiPermissoes() {
  const logado = !!(user && role);
  $('badge').innerHTML = logado
    ? `<i class="fa-solid fa-user-check"></i> ${escapeHtml(user.email)} · <b>${rotuloCargo(role)}</b>`
    : '<i class="fa-solid fa-eye"></i> Desconectado';
  $('btn-entrar').classList.toggle('hidden', logado);
  $('btn-sair').classList.toggle('hidden', !logado);

  const okEdit = podeEditar();
  const okQual = ehQualidadeOuGestao();
  $('btn-novo-topico').disabled = !okQual;
  $('btn-vincular').disabled = !(okEdit && cur?.kind === 'natureza');
  $('btn-excluir').disabled = !okQual;

  const blocoUser = $('bloco-notificacao-usuario');
  const blocoQual = $('bloco-qualidade-gestao');
  if (!logado) {
    blocoUser.classList.add('hidden');
    blocoQual.classList.add('hidden');
  } else if (okQual) {
    blocoUser.classList.add('hidden');
    blocoQual.classList.remove('hidden');
    const contestadas = FICHAS.filter(f => f.status === 'contestada').length;
    $('qtd-notif-qualidade').textContent = String(FICHAS.length);
    $('btn-central-qualidade').classList.toggle('has-alert', contestadas > 0);
    $('texto-notif-qualidade').innerHTML = contestadas
      ? `<b>${FICHAS.length}</b> monitorias · <span style="color:#dc2626;font-weight:700">${contestadas} contestada(s)</span>`
      : `<b>${FICHAS.length}</b> monitorias registradas.`;
  } else {
    blocoQual.classList.add('hidden');
    blocoUser.classList.remove('hidden');
    const minhas = minhasFichasUsuario();
    const pendentes = minhas.filter(f => f.status === 'enviada' && !f.respostas?._vistoUsuario).length;
    $('qtd-notif-usuario').textContent = String(minhas.length);
    $('btn-notif-usuario').classList.toggle('has-alert', pendentes > 0);
    $('texto-notif-usuario').textContent = pendentes
      ? `${pendentes} monitoria(s) aguardando sua ciência/visto.`
      : `Total de ${minhas.length} monitoria(s) recebida(s).`;
  }
}

async function carregarPapel(u) {
  user = u || null; role = null;
  if (user) {
    const { data, error } = await sb.from('PERFIS_ACESSO').select('papel').eq('id', user.id).maybeSingle();
    if (!data && !error) {
      await sb.from('PERFIS_ACESSO').upsert([{ id: user.id, email: user.email, papel: 'user' }], { onConflict: 'id' });
      role = 'user';
    } else {
      role = norm(data?.papel) || 'user';
    }
    await carregarFichasPreenchidas();
  } else {
    FICHAS = [];
  }
  uiPermissoes();
  if (cur) reabrirAtualSemLimpar();
  if (!$('secao-alinhamentos-gerais').classList.contains('hidden')) renderizarAlinhamentosGerais();
  if (!$('central-fichas').classList.contains('hidden')) abrirCentralFichas();
}

function abrirAcesso(aba) {
  modo = aba;
  $('acesso-titulo').textContent = aba === 'login' ? 'Entrar na Wiki' : 'Criar conta (Acesso imediato)';
  $('a-ok').textContent = aba === 'login' ? 'Entrar' : 'Cadastrar e entrar';
  $('msg').textContent = '';
  $('modal-acesso').classList.remove('hidden');
}
function fecharAcesso() { $('modal-acesso').classList.add('hidden'); }
async function sair() {
  formIniciado = false; fichaAtivaId = null; modoEdicaoAberto = false;
  await sb.auth.signOut();
  await carregarPapel(null);
  voltarInicio();
}

$('form-acesso').onsubmit = async e => {
  e.preventDefault();
  const email = $('a-email').value.trim(), password = $('a-senha').value;
  $('a-ok').disabled = true; $('msg').textContent = 'Processando...';
  try {
    if (modo === 'login') {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await carregarPapel(data.user);
      fecharAcesso();
    } else {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) throw error;
      let usuarioAtivo = data.session?.user || data.user;
      if (!data.session) {
        const loginRes = await sb.auth.signInWithPassword({ email, password });
        if (loginRes.error) {
          throw new Error('Desative "Confirm email" em Authentication > Providers > Email no Supabase para login imediato.');
        }
        usuarioAtivo = loginRes.data.user;
      }
      if (usuarioAtivo) {
        await sb.from('PERFIS_ACESSO').upsert([{ id: usuarioAtivo.id, email: usuarioAtivo.email, papel: 'user' }], { onConflict: 'id' });
        await carregarPapel(usuarioAtivo);
        fecharAcesso();
      }
    }
  } catch (err) { $('msg').textContent = err.message || 'Falha na autenticação.'; }
  finally { $('a-ok').disabled = false; }
};

/* ===== Carregamento de Dados ===== */
async function carregarFichasPreenchidas() {
  if (!user) { FICHAS = []; return; }
  const { data } = await sb.from('FICHAS_PREENCHIDAS').select('*').order('updated_at', { ascending: false });
  FICHAS = data || [];
}

async function carregarAlinhamentosGerais() {
  const { data, error } = await sb.from('ALINHAMENTOS_GERAIS').select('*').order('fixado', { ascending: false }).order('published_at', { ascending: false });
  if (!error && Array.isArray(data)) ALINHAMENTOS_GERAIS = data;
  $('qtd-alinhamentos-sidebar').textContent = String(ALINHAMENTOS_GERAIS.length);
  const btnHome = $('btn-home-ag');
  if (btnHome) btnHome.innerHTML = `<i class="fa-solid fa-bullhorn"></i> Alinhamentos Gerais (${ALINHAMENTOS_GERAIS.length})`;
}

async function carregarDados() {
  try {
    const [rn, ra, rt] = await Promise.all([
      sb.from('NATUREZAS').select('*').order('id', { ascending: true }),
      sb.from('ARTIGOS').select('*'),
      sb.from('TOPICOS_COPOM').select('*').order('id', { ascending: true })
    ]);
    if (rn.error) throw rn.error;
    if (ra.error) throw ra.error;
    N = rn.data || []; A = ra.data || []; T = rt.data || [];
    await Promise.all([carregarAlinhamentosGerais(), user ? carregarFichasPreenchidas() : Promise.resolve()]);
    $('status').innerHTML = '<i class="fa-solid fa-circle" style="color:#16a34a;font-size:8px"></i> Online';
    atualizarSidebar();
    uiPermissoes();
  } catch (err) {
    console.error(err);
    $('status').innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="color:#dc2626"></i> Erro de conexão';
  }
}

/* ===== Helpers de Texto, Data e Conteúdo ===== */
function conteudoVazio(html) {
  if (!html) return true;
  const d = new DOMParser().parseFromString(html, 'text/html');
  return !d.body.textContent.replace(/[\s​ ]/g, '') && !d.querySelector('img[src],iframe[src],video[src]');
}
function textoLimpo(html) {
  if (!html) return '';
  const d = new DOMParser().parseFromString(html, 'text/html');
  return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
}
function sanitizarHtml(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,object,embed,link,meta,form').forEach(el => el.remove());
  doc.querySelectorAll('*').forEach(el => {
    [...el.attributes].forEach(attr => {
      const n = attr.name.toLowerCase(), v = String(attr.value || '').trim().toLowerCase();
      if (n.startsWith('on') || ((n === 'href' || n === 'src') && v.startsWith('javascript:'))) el.removeAttribute(attr.name);
    });
  });
  return doc.body.innerHTML;
}
function dataCurta(iso) {
  if (!iso) return '';
  const s = String(iso).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; }
  const d = new Date(iso);
  return !isNaN(d) ? d.toLocaleDateString('pt-BR') : '';
}
function formatarDataHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return dataCurta(iso);
  return `${d.toLocaleDateString('pt-BR')} às ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const artigoDe = n => (n && n.artigo_id) ? A.find(a => a.id === n.artigo_id) : null;
const naturezaTemConteudo = n => {
  const art = artigoDe(n);
  return !!art && (!conteudoVazio(art.conteudo) || !!art.eh_formulario);
};
const minhasFichasUsuario = () => !user ? [] : FICHAS.filter(f =>
  ['enviada', 'finalizada', 'contestada', 'reajustada'].includes(f.status) &&
  (norm(f.usuario_email) === norm(user.email) || f.usuario_id === user.id)
);

/* ===== SIDEBAR & PÁGINA INICIAL ===== */
function atualizarSidebar() {
  const boxTop = $('lista-topicos'); boxTop.replaceChildren();
  $('contador-topicos').textContent = `${T.length} tópico(s) / ficha(s)`;
  T.forEach(t => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'nav';
    if (cur?.kind === 'topico' && cur.id === t.id) b.setAttribute('aria-current', 'page');
    b.innerHTML = `<span class="c"><i class="fa-solid ${t.eh_formulario ? 'fa-clipboard-check' : 'fa-file-lines'}"></i></span><span>${escapeHtml(t.titulo)}</span>`;
    b.onclick = () => { selecionarTopico(t.id); fecharBusca(); fecharDrawerMobile(); };
    boxTop.append(b);
  });

  /* REGRA 1: Na barra lateral esquerda aparecem APENAS naturezas que possuem conteúdo */
  const filtro = norm($('filtro-sidebar-nat')?.value || '');
  const boxNat = $('lista'); boxNat.replaceChildren();
  const comConteudo = N.filter(naturezaTemConteudo);
  const filtradas = comConteudo.filter(n => !filtro || norm(`${n.id} ${n.natureza}`).includes(filtro));

  $('contador').textContent = `${comConteudo.length} natureza(s) publicada(s)`;
  if (!filtradas.length) {
    boxNat.innerHTML = `<div class="muted">${comConteudo.length ? 'Nenhuma encontrada no filtro.' : 'Nenhuma natureza publicada ainda. Use a busca no topo para localizar e editar.'}</div>`;
  } else {
    filtradas.forEach(n => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'nav';
      if (cur?.kind === 'natureza' && cur.id === n.id) b.setAttribute('aria-current', 'page');
      b.innerHTML = `<span class="c">${escapeHtml(n.id)}</span><span>${escapeHtml(n.natureza)}</span>`;
      b.onclick = () => { selecionarNatureza(n.id); fecharBusca(); fecharDrawerMobile(); };
      boxNat.append(b);
    });
  }
  renderRecentes();
}
$('filtro-sidebar-nat').oninput = () => atualizarSidebar();

function renderRecentes() {
  const ul = $('recentes'); ul.replaceChildren();

  /* REGRA 1: Página inicial exibe APENAS 'recentes' ordenados por DATA DE CRIAÇÃO (created_at)
     e somente naturezas que possuem conteúdo */
  const itens = [
    ...ALINHAMENTOS_GERAIS.map(ag => ({
      criadoEm: new Date(ag.created_at || ag.published_at || 0).getTime(),
      dataStr: dataCurta(ag.created_at || ag.published_at),
      titulo: `Alinhamento Geral · ${ag.titulo}`,
      resumo: textoLimpo(ag.conteudo_html).slice(0, 130),
      meta: `Criado em ${dataCurta(ag.created_at || ag.published_at)} · ${ag.autor_nome || 'Equipe'}`,
      onClick: () => abrirAlinhamentosGerais(ag.id)
    })),
    ...T.map(t => ({
      criadoEm: new Date(t.created_at || 0).getTime(),
      dataStr: dataCurta(t.created_at),
      titulo: `${t.eh_formulario ? 'Ficha QA' : 'Tópico'} · ${t.titulo}`,
      resumo: t.eh_formulario ? 'Ficha de Monitoria de Qualidade' : textoLimpo(t.conteudo).slice(0, 130),
      meta: `Criado em ${dataCurta(t.created_at)}`,
      onClick: () => selecionarTopico(t.id)
    })),
    ...N.filter(naturezaTemConteudo).map(n => {
      const a = artigoDe(n);
      return {
        criadoEm: new Date(a.created_at || 0).getTime(),
        dataStr: dataCurta(a.created_at),
        titulo: `${n.id} · ${n.natureza}`,
        resumo: textoLimpo(a.conteudo).slice(0, 130),
        meta: `Manual da Natureza · Criado em ${dataCurta(a.created_at)}`,
        onClick: () => selecionarNatureza(n.id)
      };
    })
  ].sort((a, b) => b.criadoEm - a.criadoEm).slice(0, 9);

  if (!itens.length) {
    ul.innerHTML = '<li class="muted">Nenhuma publicação recente encontrada.</li>';
    return;
  }
  itens.forEach(i => {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<b>${escapeHtml(i.titulo)}</b><span>${escapeHtml(i.resumo || 'Sem descrição textual')}</span><small>${escapeHtml(i.meta)}</small>`;
    if (i.onClick) b.onclick = i.onClick;
    li.append(b); ul.append(li);
  });
}

function esconderSecoes() {
  ['home', 'central-fichas', 'secao-alinhamentos-gerais', 'artigo', 'rail-art'].forEach(id => $(id).classList.add('hidden'));
  $('nav-alinhamentos-gerais').removeAttribute('aria-current');
}

function voltarInicio() {
  cur = null; formIniciado = false; fichaAtivaId = null; modoEdicaoAberto = false;
  esconderSecoes();
  $('home').classList.remove('hidden');
  atualizarSidebar();
  fecharDrawerMobile();
}

/* ===== BUSCA GLOBAL (inclui TODAS as naturezas, mesmo sem conteúdo) ===== */
function fecharBusca() { $('res').classList.add('hidden'); }
function limparDatasBusca() { $('busca-data-de').value = ''; $('busca-data-ate').value = ''; pesquisar($('busca').value); }
function pesquisar(v) {
  const termo = norm(v), termos = termo ? termo.split(/\s+/) : [];
  const de = $('busca-data-de').value, ate = $('busca-data-ate').value;
  if (!termos.length && !de && !ate) return fecharBusca();
  const box = $('res'); box.replaceChildren();
  const res = [];
  const okData = iso => { const d = String(iso || '').slice(0, 10); return (!de || d >= de) && (!ate || d <= ate); };

  ALINHAMENTOS_GERAIS.forEach(ag => {
    if (!okData(ag.published_at || ag.created_at)) return;
    const txt = textoLimpo(ag.conteudo_html);
    if (termos.every(k => norm(`${ag.titulo} ${ag.autor_nome} ${txt}`).includes(k))) {
      res.push({ badge: 'Alinhamento', title: ag.titulo, snip: txt.slice(0, 110), fn: () => { abrirAlinhamentosGerais(ag.id); fecharBusca(); } });
    }
  });
  T.forEach(t => {
    if (!okData(t.alignment_date || t.created_at)) return;
    const txt = textoLimpo(t.conteudo);
    if (termos.every(k => norm(`${t.titulo} ${t.categoria} ${txt}`).includes(k))) {
      res.push({ badge: t.eh_formulario ? 'Ficha QA' : 'Tópico', title: t.titulo, snip: txt.slice(0, 110), fn: () => { selecionarTopico(t.id); fecharBusca(); } });
    }
  });
  N.forEach(n => {
    const art = artigoDe(n);
    if ((de || ate) && !okData(art?.alignment_date || art?.created_at)) return;
    const txt = art ? textoLimpo(art.conteudo) : '';
    const semManual = !naturezaTemConteudo(n);
    if (termos.every(k => norm(`${n.id} ${n.natureza} ${txt}`).includes(k))) {
      res.push({
        badge: semManual ? 'Natureza (sem manual)' : 'Natureza',
        title: `${n.id} · ${n.natureza}`,
        snip: txt ? txt.slice(0, 110) : 'Clique para abrir ou cadastrar o manual desta natureza.',
        fn: () => { selecionarNatureza(n.id); fecharBusca(); }
      });
    }
  });

  if (!res.length) box.innerHTML = '<p class="muted">Nenhum resultado encontrado.</p>';
  else res.slice(0, 45).forEach(r => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'res-item';
    b.innerHTML = `<div class="res-top"><span class="res-badge">${escapeHtml(r.badge)}</span><span class="res-title">${escapeHtml(r.title)}</span></div>${r.snip ? `<span class="res-snip">${escapeHtml(r.snip)}</span>` : ''}`;
    b.onclick = r.fn; box.append(b);
  });
  box.classList.remove('hidden');
}
$('busca').oninput = e => pesquisar(e.target.value);
$('busca-data-de').onchange = () => pesquisar($('busca').value);
$('busca-data-ate').onchange = () => pesquisar($('busca').value);
$('form-busca').onsubmit = e => { e.preventDefault(); pesquisar($('busca').value); };
document.addEventListener('click', e => { if (!e.target.closest('.search')) fecharBusca(); });

/* ===== EDITOR QUILL (CORREÇÃO DO PASTE DUPLICADO DE IMAGEM) ===== */
function garantirQuillFormatos() {
  if (window.__quillOk) return;
  const P = Quill.import('parchment');
  const Sz = Quill.import('attributors/style/size'); Sz.whitelist = ['12px', '14px', '16px', '18px', '20px', '24px', '32px']; Quill.register(Sz, true);
  Quill.register(new P.ClassAttributor('fxestilo', 'fx-estilo', { scope: P.Scope.INLINE, whitelist: ['arcoiris', 'brilho', 'neon', 'fogo', 'ouro', 'sombra', 'contorno'] }), true);
  Quill.register(new P.ClassAttributor('fxanim', 'fx-anim', { scope: P.Scope.INLINE, whitelist: ['pulsar', 'tremer', 'quicar', 'flutuar', 'piscar', 'balancar', 'onda'] }), true);
  Quill.register(new P.Attributor('fxcolor', 'data-fxcolor', { scope: P.Scope.INLINE }), true);
  window.__quillOk = true;
}

function criarInstanciaQuill(seletor, fxId, inputFileId, statusId, prefixoUpload, placeholder) {
  garantirQuillFormatos();
  const container = document.querySelector(seletor);
  if (!container) return null;

  /* Evita duplicar listeners caso o container já tenha sido inicializado */
  if (container.__quillInstance) return container.__quillInstance;

  const q = new Quill(seletor, {
    theme: 'snow',
    placeholder,
    modules: {
      toolbar: {
        container: [
          [{ header: [1, 2, 3, false] }], [{ size: ['12px', '14px', '16px', '18px', '20px', '24px', '32px'] }],
          ['bold', 'italic', 'underline', 'strike'], [{ color: [] }, { background: [] }], [{ align: [] }],
          [{ list: 'ordered' }, { list: 'bullet' }], ['blockquote', 'link', 'image', 'video'], ['clean']
        ],
        handlers: {
          image: () => $(inputFileId).click(),
          video: () => {
            const url = prompt('Cole o link da imagem ou vídeo (YouTube / .mp4):'); if (!url) return;
            q.focus(); const r = q.getSelection(true) || { index: q.getLength() };
            const u = url.replace('watch?v=', 'embed/').replace('youtu.be/', 'www.youtube.com/embed/');
            q.insertEmbed(r.index, /\.(jpe?g|gif|png|webp)(\?.*)?$/i.test(url) ? 'image' : 'video', u, 'user');
          }
        }
      }
    }
  });

  const tb = q.getModule('toolbar').container;
  if ($(fxId)) tb.after($(fxId));

  let uploadEmAndamento = false;
  const processarUpload = async file => {
    if (!file || uploadEmAndamento) return;
    uploadEmAndamento = true;
    if ($(statusId)) $(statusId).textContent = 'Otimizando e enviando imagem...';
    try {
      const url = await uploadImagemOtimizada(file, prefixoUpload);
      q.focus();
      const r = q.getSelection(true) || { index: q.getLength() };
      q.insertEmbed(r.index, 'image', url, 'user');
      q.setSelection(r.index + 1, 0, 'user');
      if ($(statusId)) $(statusId).textContent = 'Imagem inserida com sucesso!';
    } catch (err) {
      if ($(statusId)) $(statusId).textContent = err.message;
      alert(err.message);
    } finally {
      uploadEmAndamento = false;
    }
  };

  /* CORREÇÃO: Intercepta o paste na fase de captura e bloqueia o matcher nativo do Quill 2
     para impedir que a imagem seja inserida 2 vezes (1x base64 + 1x URL do Storage). */
  q.root.addEventListener('paste', async e => {
    const items = [...(e.clipboardData?.items || [])];
    const imgItem = items.find(i => i.type && i.type.startsWith('image/'));
    if (imgItem) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const file = imgItem.getAsFile();
      if (file) await processarUpload(file);
    }
  }, true);

  q.root.addEventListener('drop', async e => {
    const files = [...(e.dataTransfer?.files || [])];
    const imgFile = files.find(f => f.type && f.type.startsWith('image/'));
    if (imgFile) {
      e.preventDefault();
      e.stopImmediatePropagation();
      await processarUpload(imgFile);
    }
  }, true);

  $(inputFileId).onchange = async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) await processarUpload(f);
  };

  container.__quillInstance = q;
  return q;
}

function corDigitando(v) { if (quill) { quill.focus(); quill.format('color', v, 'user'); } }
function resetCor() { if (quill) { quill.focus(); quill.format('color', false, 'user'); } }
function fxAplicar(fmt, val) { if (!quill) return; quill.focus(); const r = quill.getSelection(true); if (r?.length) quill.format(fmt, val || false, 'user'); }
function limparFx() { if (!quill) return; quill.focus(); ['fxestilo', 'fxanim', 'fxcolor'].forEach(f => quill.format(f, false, 'user')); }
function agCorDigitando(v) { if (agQuill) { agQuill.focus(); agQuill.format('color', v, 'user'); } }
function agResetCor() { if (agQuill) { agQuill.focus(); agQuill.format('color', false, 'user'); } }
function agFxAplicar(fmt, val) { if (!agQuill) return; agQuill.focus(); const r = agQuill.getSelection(true); if (r?.length) agQuill.format(fmt, val || false, 'user'); }
function agLimparFx() { if (!agQuill) return; agQuill.focus(); ['fxestilo', 'fxanim', 'fxcolor'].forEach(f => agQuill.format(f, false, 'user')); }

/* ===== MURAL DE ALINHAMENTOS GERAIS ===== */
function abrirLightboxAg(src) { $('ag-lightbox-img').src = src; $('ag-lightbox').classList.remove('hidden'); }
function fecharLightboxAg() { $('ag-lightbox').classList.add('hidden'); }

async function abrirAlinhamentosGerais(focarId = null) {
  cur = null; formIniciado = false; fichaAtivaId = null; modoEdicaoAberto = false;
  esconderSecoes();
  $('secao-alinhamentos-gerais').classList.remove('hidden');
  $('nav-alinhamentos-gerais').setAttribute('aria-current', 'page');
  fecharDrawerMobile();
  await carregarAlinhamentosGerais();
  renderizarAlinhamentosGerais();
  if (focarId) setTimeout(() => document.getElementById(`ag-post-${focarId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
}

function editarAlinhamentoGeral(id) {
  agEditandoId = id;
  renderizarAlinhamentosGerais();
  $('ag-composer-box')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function cancelarEdicaoAg() { agEditandoId = null; renderizarAlinhamentosGerais(); }

async function salvarAlinhamentoGeral() {
  if (!user) {
    alert('Faça login antes de salvar um Alinhamento Geral.');
    return abrirAcesso('login');
  }
  const titulo = $('ag-titulo')?.value.trim() || '';
  const autor_nome = $('ag-autor-nome')?.value.trim() || user.email;
  const pubRaw = $('ag-data-publicacao')?.value || '';
  const fixado = !!$('ag-fixado')?.checked;
  const conteudo_html = agQuill ? agQuill.root.innerHTML : ($('ag-editor')?.innerHTML || '');
  const fb = $('ag-feedback-msg');

  if (!titulo) {
    if (fb) fb.textContent = 'Informe o título do alinhamento antes de salvar.';
    $('ag-titulo')?.focus();
    return;
  }
  if (conteudoVazio(conteudo_html)) {
    if (fb) fb.textContent = 'Escreva o conteúdo do alinhamento antes de salvar.';
    agQuill?.focus();
    return;
  }

  const btnTop = $('btn-salvar-ag-top'), btnBot = $('btn-salvar-ag-bottom');
  if (btnTop) btnTop.disabled = true;
  if (btnBot) btnBot.disabled = true;
  if (fb) fb.textContent = 'Salvando alinhamento...';

  const payload = {
    titulo, conteudo_html, autor_nome,
    autor_email: user.email,
    published_at: pubRaw ? new Date(pubRaw).toISOString() : new Date().toISOString(),
    updated_at: new Date().toISOString(),
    fixado
  };

  try {
    let salvoId = agEditandoId;
    if (agEditandoId) {
      const { error } = await sb.from('ALINHAMENTOS_GERAIS').update(payload).eq('id', agEditandoId);
      if (error) throw error;
    } else {
      const { data, error } = await sb.from('ALINHAMENTOS_GERAIS').insert([{ ...payload, created_at: new Date().toISOString() }]).select().single();
      if (error) throw error;
      salvoId = data?.id || null;
    }
    agEditandoId = null;
    await carregarAlinhamentosGerais();
    renderRecentes();
    renderizarAlinhamentosGerais();
    const msgAfter = $('ag-feedback-msg');
    if (msgAfter) msgAfter.textContent = 'Alinhamento salvo com sucesso!';
    if (salvoId) setTimeout(() => document.getElementById(`ag-post-${salvoId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  } catch (err) {
    const msgErr = 'Erro ao salvar alinhamento: ' + (err.message || err);
    if (fb) fb.textContent = msgErr;
    alert(msgErr);
  } finally {
    const b1 = $('btn-salvar-ag-top'), b2 = $('btn-salvar-ag-bottom');
    if (b1) b1.disabled = false;
    if (b2) b2.disabled = false;
  }
}

async function excluirAlinhamentoGeral(id) {
  if (!ehQualidadeOuGestao()) return;
  if (!confirm('Excluir este alinhamento permanentemente?')) return;
  const { error } = await sb.from('ALINHAMENTOS_GERAIS').delete().eq('id', id);
  if (error) return alert(error.message);
  await carregarAlinhamentosGerais();
  renderRecentes();
  renderizarAlinhamentosGerais();
}

async function enviarComentarioAg(id) {
  if (!user) return alert('Entre na sua conta para confirmar ciência ou comentar.');
  const inp = $(`ag-reply-${id}`); const texto = inp?.value.trim();
  if (!texto) return;
  const item = ALINHAMENTOS_GERAIS.find(x => String(x.id) === String(id)); if (!item) return;
  const comentarios = [...(item.comentarios || []), {
    id: `rep_${Date.now()}`, autor: user.email, texto, data: new Date().toISOString()
  }];
  const { error } = await sb.from('ALINHAMENTOS_GERAIS').update({ comentarios }).eq('id', id);
  if (error) return alert(error.message);
  await carregarAlinhamentosGerais();
  renderizarAlinhamentosGerais();
}

function renderizarAlinhamentosGerais() {
  const cont = $('ag-conteudo');
  const okEdit = podeEditar();
  const okDel = ehQualidadeOuGestao();
  const editItem = agEditandoId ? ALINHAMENTOS_GERAIS.find(x => String(x.id) === String(agEditandoId)) : null;

  const termo = norm(agFiltroTexto);
  const lista = ALINHAMENTOS_GERAIS.filter(ag => {
    const dia = String(ag.published_at || '').slice(0, 10);
    if (agFiltroDe && dia < agFiltroDe) return false;
    if (agFiltroAte && dia > agFiltroAte) return false;
    if (termo && !norm(`${ag.titulo} ${ag.autor_nome} ${textoLimpo(ag.conteudo_html)}`).includes(termo)) return false;
    return true;
  });

  /* Composer exibido apenas quando o usuário autorizado clica em "+ Novo Alinhamento" ou "Editar" */
  const mostrarComposer = okEdit && (agEditandoId !== null);
  const composerHtml = mostrarComposer ? `
    <div class="ag-composer" id="ag-composer-box">
      <div class="ag-composer-head">
        <b><i class="fa-solid fa-pen-nib"></i> ${editItem ? 'Editando Alinhamento Geral' : 'Novo Alinhamento Geral'}</b>
        <div class="btn-row">
          <button type="button" class="btn" onclick="cancelarEdicaoAg()">Fechar</button>
          <button type="button" class="btn pri" id="btn-salvar-ag-top" onclick="salvarAlinhamentoGeral()">
            <i class="fa-solid fa-floppy-disk"></i> ${editItem ? 'Salvar alterações' : 'Publicar Alinhamento'}
          </button>
        </div>
      </div>
      <div id="ag-feedback-msg" class="muted"></div>
      <div class="ag-composer-grid">
        <label class="field span-full">Título do Alinhamento *
          <input type="text" id="ag-titulo" placeholder="Ex.: Novo procedimento de despacho em ocorrências de trânsito" value="${escapeHtml(editItem?.titulo || '')}">
        </label>
        <label class="field">Responsável
          <input type="text" id="ag-autor-nome" value="${escapeHtml(editItem?.autor_nome || user?.email || '')}">
        </label>
        <label class="field">Data/Hora
          <input type="datetime-local" id="ag-data-publicacao" value="${editItem?.published_at ? new Date(editItem.published_at).toISOString().slice(0, 16) : new Date().toISOString().slice(0, 16)}">
        </label>
        <label class="field">Destaque
          <span class="check-inline" style="padding:6px 0;color:var(--ink)">
            <input type="checkbox" id="ag-fixado" ${editItem?.fixado ? 'checked' : ''}> Fixar no topo
          </span>
        </label>
      </div>
      <div id="ag-quill-wrap">
        <div id="ag-editor"></div>
        <div id="ag-fxstrip" class="ag-fxstrip">
          <span class="it"><label for="ag-cor-dig">Cor</label><input type="color" id="ag-cor-dig" value="#dc2626" oninput="agCorDigitando(this.value)"><button type="button" class="btn-link" onclick="agResetCor()">Reset</button></span>
          <span class="it"><label for="ag-fx-estilo">Efeito</label><select id="ag-fx-estilo" onchange="agFxAplicar('fxestilo',this.value)"><option value="">Nenhum</option><option value="arcoiris">Rainbow</option><option value="brilho">Brilho</option><option value="neon">Neon</option><option value="fogo">Fogo</option><option value="ouro">Ouro</option></select></span>
          <span class="it"><label for="ag-fx-anim">Animação</label><select id="ag-fx-anim" onchange="agFxAplicar('fxanim',this.value)"><option value="">Nenhuma</option><option value="pulsar">Pulsar</option><option value="piscar">Piscar</option></select></span>
          <button type="button" class="btn btn-xs" onclick="agLimparFx()">Limpar FX</button>
        </div>
      </div>
      <div class="builder-toggle-row">
        <span id="ag-upst" class="muted">Cole prints com Ctrl+V (otimizados automaticamente).</span>
        <button type="button" class="btn pri" id="btn-salvar-ag-bottom" onclick="salvarAlinhamentoGeral()">
          <i class="fa-solid fa-floppy-disk"></i> ${editItem ? 'Salvar alterações' : 'Publicar Alinhamento'}
        </button>
      </div>
      <input type="file" id="ag-arquivo-img" accept="image/*" class="hidden">
    </div>
  ` : '';

  const feedHtml = lista.length ? lista.map(ag => `
    <article class="ag-post ${ag.fixado ? 'pinned' : ''}" id="ag-post-${ag.id}">
      <div class="ag-post-main">
        <div class="ag-post-header">
          <div>
            <div class="ag-author-name">${escapeHtml(ag.autor_nome || 'Equipe')}</div>
            <div class="ag-post-meta">
              <span>${formatarDataHora(ag.published_at)}</span>
              ${ag.fixado ? '<span>· <i class="fa-solid fa-thumbtack"></i> Fixado</span>' : ''}
            </div>
          </div>
          ${okEdit ? `<div class="btn-row">
            <button type="button" class="btn btn-xs" onclick="editarAlinhamentoGeral(${ag.id})"><i class="fa-solid fa-pen"></i> Editar</button>
            ${okDel ? `<button type="button" class="btn btn-xs danger" onclick="excluirAlinhamentoGeral(${ag.id})"><i class="fa-solid fa-trash"></i></button>` : ''}
          </div>` : ''}
        </div>
        <h2 class="ag-post-title">${escapeHtml(ag.titulo)}</h2>
        <div class="ag-post-body ql-editor">${sanitizarHtml(ag.conteudo_html)}</div>
      </div>
      <div class="ag-post-footer">
        ${(ag.comentarios || []).length ? `<div class="ag-comments-list">${ag.comentarios.map(c => `
          <div class="ag-comment-item">
            <div><b>${escapeHtml(c.autor)}:</b> ${escapeHtml(c.texto)}</div>
            <span class="muted">${formatarDataHora(c.data)}</span>
          </div>`).join('')}</div>` : ''}
        <div class="ag-reply-row">
          <input type="text" class="ag-reply-input" id="ag-reply-${ag.id}" placeholder="${user ? 'Confirmar ciência ou comentar...' : 'Entre na conta para comentar...'}" ${user ? '' : 'disabled'} onkeydown="if(event.key==='Enter'){event.preventDefault();enviarComentarioAg(${ag.id})}">
          <button type="button" class="btn" ${user ? '' : 'disabled'} onclick="enviarComentarioAg(${ag.id})"><i class="fa-solid fa-paper-plane"></i></button>
        </div>
      </div>
    </article>
  `).join('') : '<div class="ag-post" style="padding:20px;text-align:center"><p class="muted">Nenhum alinhamento publicado ainda.</p></div>';

  agQuill = null;
  cont.innerHTML = `
    <div class="ag-topbar">
      <div><span class="res-badge">Mural da Equipe</span><h1><i class="fa-solid fa-bullhorn"></i> Alinhamentos Gerais (${lista.length})</h1></div>
      <div class="btn-row">
        ${okEdit && !mostrarComposer ? `<button type="button" class="btn pri" onclick="editarAlinhamentoGeral(0)"><i class="fa-solid fa-plus"></i> Novo Alinhamento</button>` : ''}
        <button type="button" class="btn" onclick="voltarInicio()"><i class="fa-solid fa-house"></i> Início</button>
      </div>
    </div>
    ${composerHtml}
    <div class="ag-filter-bar">
      <input type="search" id="ag-filtro-texto" placeholder="Filtrar alinhamentos..." value="${escapeHtml(agFiltroTexto)}">
      <label>De: <input type="date" id="ag-filtro-de" value="${agFiltroDe}"></label>
      <label>Até: <input type="date" id="ag-filtro-ate" value="${agFiltroAte}"></label>
      <button type="button" class="btn btn-xs" onclick="agFiltroTexto='';agFiltroDe='';agFiltroAte='';renderizarAlinhamentosGerais()">Limpar</button>
    </div>
    <div class="ag-feed">${feedHtml}</div>
  `;

  $('ag-filtro-texto').oninput = e => { agFiltroTexto = e.target.value; renderizarAlinhamentosGerais(); };
  $('ag-filtro-de').onchange = e => { agFiltroDe = e.target.value; renderizarAlinhamentosGerais(); };
  $('ag-filtro-ate').onchange = e => { agFiltroAte = e.target.value; renderizarAlinhamentosGerais(); };
  cont.querySelectorAll('.ag-post-body img').forEach(img => img.onclick = () => abrirLightboxAg(img.src));

  if (mostrarComposer) {
    agQuill = criarInstanciaQuill('#ag-editor', 'ag-fxstrip', 'ag-arquivo-img', 'ag-upst', 'alinhamento', 'Escreva o alinhamento para toda a equipe...');
    agQuill.root.innerHTML = editItem?.conteudo_html || '';
  }
}

/* ===== MODO DE EDIÇÃO SOB DEMANDA (FECHADO POR PADRÃO) ===== */
function atualizarBotoesEdicaoArtigo() {
  const box = $('art-edit-controls');
  box.replaceChildren();
  if (!podeEditar() || !cur) return;

  if (!modoEdicaoAberto) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn pri';
    btn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Editar';
    btn.onclick = abrirModoEdicao;
    box.append(btn);
  } else {
    const btnSalvar = document.createElement('button');
    btnSalvar.type = 'button';
    btnSalvar.className = 'btn pri';
    btnSalvar.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar';
    btnSalvar.onclick = salvarAtual;

    const btnCancelar = document.createElement('button');
    btnCancelar.type = 'button';
    btnCancelar.className = 'btn';
    btnCancelar.innerHTML = '<i class="fa-solid fa-xmark"></i> Fechar edição';
    btnCancelar.onclick = fecharModoEdicao;

    box.append(btnSalvar, btnCancelar);
  }
}

function abrirModoEdicao() {
  if (!podeEditar() || !cur) return;
  modoEdicaoAberto = true;
  const reg = cur.kind === 'natureza' ? artigoDe(N.find(x => x.id === cur.id)) : T.find(x => x.id === cur.id);
  renderizarPainelEdicao(reg);
  atualizarBotoesEdicaoArtigo();
  $('edicao')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function fecharModoEdicao() {
  modoEdicaoAberto = false;
  $('edicao').classList.add('hidden');
  atualizarBotoesEdicaoArtigo();
}

function renderizarPainelEdicao(reg) {
  const box = $('edicao');
  if (!podeEditar() || !modoEdicaoAberto) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  if (!quill) quill = criarInstanciaQuill('#editor', 'fxstrip', 'arquivo', 'upst', 'artigo', 'Escreva o manual, exemplos ou orientações...');
  quill.root.innerHTML = (reg && !conteudoVazio(reg.conteudo)) ? reg.conteudo : '';
  $('fb-alignment-date').value = String(reg?.alignment_date || hojeISO()).slice(0, 10);

  const ehForm = !!reg?.eh_formulario;
  $('chk-eh-form').checked = ehForm;
  rascunhoForm = normalizarFormConfig(reg?.form_config);
  $('fb-subtitulo').value = rascunhoForm.subtitulo;
  $('fb-nota-corte').value = rascunhoForm.notaCorte ?? 85;
  $('fb-header-cor').value = rascunhoForm.headerCor;
  $('fb-accent-cor').value = rascunhoForm.accentCor;
  toggleFormBuilder(ehForm);
}

/* ===== SELEÇÃO DE NATUREZA / TÓPICO ===== */
function selecionarNatureza(id, limpar = true) {
  const n = N.find(x => x.id === id); if (!n) return;
  const mudouItem = !(cur?.kind === 'natureza' && cur.id === n.id);
  if (mudouItem) {
    formIniciado = false;
    fichaAtivaId = null;
    modoEdicaoAberto = false;
  }
  cur = { kind: 'natureza', id: n.id };
  if (limpar) fecharBusca();
  esconderSecoes();
  $('artigo').classList.remove('hidden');
  $('rail-art').classList.remove('hidden');

  const art = artigoDe(n);
  $('aba-tipo').textContent = art?.eh_formulario ? 'Ficha de Monitoria QA da Natureza' : 'Manual da Natureza Policial';
  $('titulo').textContent = `${n.id} — ${n.natureza}`;

  const vinc = N.filter(x => x.artigo_id && x.artigo_id === n.artigo_id && x.id !== n.id);
  $('subtitulo').textContent = [
    vinc.length ? `Compartilhado com ${vinc.length} natureza(s)` : 'Natureza individual',
    art?.alignment_date ? `Data ref.: ${dataCurta(art.alignment_date)}` : ''
  ].filter(Boolean).join(' · ');

  const tags = $('vinculos'); tags.replaceChildren();
  vinc.forEach(v => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = `${v.id} · ${v.natureza}`;
    b.onclick = () => selecionarNatureza(v.id); tags.append(b);
  });

  $('ficha-titulo').textContent = 'Ficha da Natureza';
  $('row-cod').classList.remove('hidden'); $('row-cat').classList.add('hidden'); $('row-vinc').classList.remove('hidden');
  $('f-cod').textContent = n.id; $('f-vinc').textContent = vinc.length;
  $('f-alinhamento').textContent = dataCurta(art?.alignment_date) || '—';
  $('f-autor').textContent = art?.autor_email || '—';
  $('f-editor').textContent = art?.editado_por || '—';
  $('f-data').textContent = dataCurta(art?.updated_at || art?.created_at) || '—';

  renderizarVisualizacao(n.natureza, art);
  renderizarPainelEdicao(art);
  atualizarBotoesEdicaoArtigo();
  montarToc(); uiPermissoes(); atualizarSidebar();
}

function selecionarTopico(id, limpar = true) {
  const t = T.find(x => x.id === id); if (!t) return;
  const mudouItem = !(cur?.kind === 'topico' && cur.id === t.id);
  if (mudouItem) {
    formIniciado = false;
    fichaAtivaId = null;
    modoEdicaoAberto = false;
  }
  cur = { kind: 'topico', id: t.id };
  if (limpar) fecharBusca();
  esconderSecoes();
  $('artigo').classList.remove('hidden');
  $('rail-art').classList.remove('hidden');

  $('aba-tipo').textContent = t.eh_formulario ? 'Ficha de Monitoria de Qualidade (QA)' : 'Tópico Operacional';
  $('titulo').textContent = t.titulo;
  $('subtitulo').textContent = `Categoria: ${t.categoria || 'Geral'} · Criado em: ${dataCurta(t.created_at)}`;
  $('vinculos').replaceChildren();

  $('ficha-titulo').textContent = 'Ficha do Tópico';
  $('row-cod').classList.add('hidden'); $('row-cat').classList.remove('hidden'); $('row-vinc').classList.add('hidden');
  $('f-cat').textContent = t.categoria || 'Geral';
  $('f-alinhamento').textContent = dataCurta(t.alignment_date) || '—';
  $('f-autor').textContent = t.autor_email || '—';
  $('f-editor').textContent = t.editado_por || '—';
  $('f-data').textContent = dataCurta(t.updated_at || t.created_at) || '—';

  renderizarVisualizacao(t.titulo, t);
  renderizarPainelEdicao(t);
  atualizarBotoesEdicaoArtigo();
  montarToc(); uiPermissoes(); atualizarSidebar();
}

function reabrirAtualSemLimpar() {
  if (!cur) return;
  cur.kind === 'natureza' ? selecionarNatureza(cur.id, false) : selecionarTopico(cur.id, false);
}

function montarToc() {
  const toc = $('toc'); toc.replaceChildren();
  const hs = $('corpo').querySelectorAll('h1,h2,h3');
  hs.forEach((h, i) => {
    if (!h.textContent.trim()) return;
    h.id = 'sec-' + i;
    const a = document.createElement('a'); a.href = '#sec-' + i; a.textContent = h.textContent;
    if (h.tagName === 'H3') a.className = 'h3';
    a.onclick = e => { e.preventDefault(); h.scrollIntoView({ behavior: 'smooth' }); };
    toc.append(a);
  });
  $('box-toc').classList.toggle('hidden', !toc.children.length);
}

/* ===== CRIAÇÃO E SALVAMENTO ===== */
function abrirNovoTopico() {
  if (!ehQualidadeOuGestao()) return alert('Apenas usuários de Qualidade ou Gestão podem criar novas fichas/tópicos.');
  $('t-titulo').value = ''; $('t-alignment-date').value = hojeISO(); $('t-msg').textContent = '';
  $('modal-topico').classList.remove('hidden');
}
function fecharNovoTopico() { $('modal-topico').classList.add('hidden'); }

$('form-topico').onsubmit = async e => {
  e.preventDefault();
  const titulo = $('t-titulo').value.trim();
  const categoria = $('t-cat').value;
  const eh_formulario = $('t-eh-form').value === 'sim';
  const alignment_date = $('t-alignment-date').value || hojeISO();
  if (!titulo) return;
  $('t-ok').disabled = true;
  try {
    if (eh_formulario && !rascunhoForm.itens.length) {
      rascunhoForm = criarModeloPadraoQA190();
    }
    const { data, error } = await sb.from('TOPICOS_COPOM').insert([{
      titulo, categoria, eh_formulario, alignment_date,
      conteudo: '', autor_email: user.email, editado_por: user.email,
      form_config: eh_formulario ? rascunhoForm : null
    }]).select().single();
    if (error) throw error;
    fecharNovoTopico();
    await carregarDados();
    selecionarTopico(data.id, true);
    if (eh_formulario) abrirModoEdicao();
  } catch (err) { $('t-msg').textContent = err.message; }
  finally { $('t-ok').disabled = false; }
};

async function salvarAtual() {
  if (!cur || !podeEditar()) return;
  $('btn-salvar').disabled = true;
  try {
    const html = quill ? quill.root.innerHTML : '';
    const vazioHtml = conteudoVazio(html);
    const ehForm = $('chk-eh-form').checked;
    const alignment_date = $('fb-alignment-date').value || hojeISO();
    const formConfig = {
      subtitulo: $('fb-subtitulo').value.trim() || 'Monitoria de Qualidade Operacional • Atendimento 190',
      notaCorte: Math.max(0, Math.min(100, Number($('fb-nota-corte').value) || 85)),
      headerCor: $('fb-header-cor').value || '#1e3a5f',
      accentCor: $('fb-accent-cor').value || '#1e3a5f',
      itens: rascunhoForm.itens
    };

    if (cur.kind === 'natureza') {
      const n = N.find(x => x.id === cur.id);
      const art = artigoDe(n);
      if (art) {
        const { error } = await sb.from('ARTIGOS').update({
          titulo: n.natureza, conteudo: vazioHtml ? '' : html, eh_formulario: ehForm,
          form_config: ehForm ? formConfig : null, alignment_date, editado_por: user.email, updated_at: new Date().toISOString()
        }).eq('id', art.id);
        if (error) throw error;
      } else {
        const { data: criado, error } = await sb.from('ARTIGOS').insert([{
          titulo: n.natureza, conteudo: vazioHtml ? '' : html, eh_formulario: ehForm,
          form_config: ehForm ? formConfig : null, alignment_date, autor_email: user.email, editado_por: user.email
        }]).select().single();
        if (error) throw error;
        await sb.from('NATUREZAS').update({ artigo_id: criado.id }).eq('id', n.id);
      }
      modoEdicaoAberto = false;
      await carregarDados();
      selecionarNatureza(n.id, false);
    } else {
      const { error } = await sb.from('TOPICOS_COPOM').update({
        conteudo: vazioHtml ? '' : html, eh_formulario: ehForm,
        form_config: ehForm ? formConfig : null, alignment_date, editado_por: user.email, updated_at: new Date().toISOString()
      }).eq('id', cur.id);
      if (error) throw error;
      modoEdicaoAberto = false;
      await carregarDados();
      selecionarTopico(cur.id, false);
    }
  } catch (err) { alert('Erro ao salvar: ' + err.message); }
  finally { $('btn-salvar').disabled = false; }
}

async function excluirAtual() {
  if (!cur || !ehQualidadeOuGestao()) return;
  if (!confirm('Excluir este conteúdo permanentemente?')) return;
  if (cur.kind === 'natureza') {
    const n = N.find(x => x.id === cur.id), art = artigoDe(n); if (!art) return;
    await sb.from('NATUREZAS').update({ artigo_id: null }).eq('id', n.id);
    if (!N.some(x => x.artigo_id === art.id && x.id !== n.id)) await sb.from('ARTIGOS').delete().eq('id', art.id);
    modoEdicaoAberto = false;
    await carregarDados();
    selecionarNatureza(n.id, false);
  } else {
    await sb.from('TOPICOS_COPOM').delete().eq('id', cur.id);
    modoEdicaoAberto = false;
    await carregarDados();
    voltarInicio();
  }
}

/* ===== VINCULAR NATUREZAS ===== */
function abrirVinculos() {
  const n = N.find(x => x.id === cur?.id), art = artigoDe(n);
  if (!art) return alert('Salve algum conteúdo nesta natureza antes de vincular.');
  sel = new Set(N.filter(x => x.artigo_id === art.id).map(x => x.id));
  $('v-ref').textContent = `Natureza base: ${n.id} · ${n.natureza}`;
  renderVinculos(''); $('modal-vinculos').classList.remove('hidden');
}
function fecharVinculos() { $('modal-vinculos').classList.add('hidden'); }
function renderVinculos(q) {
  const box = $('v-lista'); box.replaceChildren();
  N.filter(x => !q || norm(`${x.id} ${x.natureza}`).includes(norm(q))).forEach(x => {
    const lbl = document.createElement('label'), cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = sel.has(x.id); cb.disabled = x.id === cur.id;
    cb.onchange = () => cb.checked ? sel.add(x.id) : sel.delete(x.id);
    lbl.append(cb, document.createTextNode(`${x.id} · ${x.natureza}`)); box.append(lbl);
  });
}
$('v-busca').oninput = e => renderVinculos(e.target.value);
async function salvarVinculos() {
  const n = N.find(x => x.id === cur.id), art = artigoDe(n);
  const atuais = N.filter(x => x.artigo_id === art.id).map(x => x.id);
  const rem = atuais.filter(id => !sel.has(id) && id !== n.id);
  const add = [...sel].filter(id => !atuais.includes(id));
  if (rem.length) await sb.from('NATUREZAS').update({ artigo_id: null }).in('id', rem);
  if (add.length) await sb.from('NATUREZAS').update({ artigo_id: art.id }).in('id', add);
  fecharVinculos(); await carregarDados(); selecionarNatureza(n.id, false);
}

/* ===== SISTEMA DE MONITORIA DE QUALIDADE (PADRÃO QA INDUSTRY: C / PC / NC / N/A + NCG) ===== */
function normalizarFormConfig(raw) {
  const cfg = (raw && typeof raw === 'object') ? raw : {};
  const itens = Array.isArray(cfg.itens) ? cfg.itens.map(it => ({
    secao: it.secao || '1. Critérios de Avaliação',
    calculo: it.calculo === 'eliminatoria' ? 'eliminatoria' : (it.calculo === 'texto' ? 'texto' : 'ponderado'),
    peso: Number(it.peso) > 0 ? Number(it.peso) : 10,
    aceitaParcial: it.aceitaParcial !== false,
    rotulo: it.rotulo || '',
    detalhe: it.detalhe || ''
  })) : [];
  return {
    subtitulo: cfg.subtitulo || 'Monitoria de Qualidade Operacional • Atendimento 190',
    notaCorte: Number(cfg.notaCorte) || 85,
    headerCor: cfg.headerCor || '#1e3a5f',
    accentCor: cfg.accentCor || '#1e3a5f',
    itens
  };
}

function criarModeloPadraoQA190() {
  return {
    subtitulo: 'Monitoria de Qualidade • Central de Emergência 190',
    notaCorte: 85,
    headerCor: '#1e3a5f',
    accentCor: '#1e3a5f',
    itens: [
      { secao: '1. Abertura e Protocolo', calculo: 'ponderado', peso: 10, aceitaParcial: false, rotulo: '1.1 Prontidão e fraseologia institucional', detalhe: 'Atendeu em até 5s com saudação padrão clara e objetiva.' },
      { secao: '1. Abertura e Protocolo', calculo: 'ponderado', peso: 10, aceitaParcial: true, rotulo: '1.2 Postura, cordialidade e controle emocional', detalhe: 'Manteve tom respeitoso, empático e conduziu o solicitante sem interrupções bruscas.' },
      { secao: '2. Triagem e Coleta de Dados Críticos', calculo: 'ponderado', peso: 25, aceitaParcial: true, rotulo: '2.1 Confirmação completa de endereço e ponto de referência', detalhe: 'Validou município, bairro, logradouro, número/cruzamento e referência.' },
      { secao: '2. Triagem e Coleta de Dados Críticos', calculo: 'ponderado', peso: 20, aceitaParcial: true, rotulo: '2.2 Levantamento de risco, armas, suspeitos e vítimas', detalhe: 'Perguntou sobre situação em andamento, características e necessidade de apoio médico.' },
      { secao: '3. Classificação e Registro CAD', calculo: 'ponderado', peso: 20, aceitaParcial: true, rotulo: '3.1 Enquadramento correto da Natureza Policial', detalhe: 'Código da natureza compatível com o relato e prioridades aplicadas.' },
      { secao: '3. Classificação e Registro CAD', calculo: 'ponderado', peso: 15, aceitaParcial: true, rotulo: '3.2 Histórico claro, objetivo e sem abreviaturas ambíguas', detalhe: 'Despacho redigido com informações essenciais para a guarnição.' },
      { secao: '4. Falhas Graves / Tolerância Zero (NCG)', calculo: 'eliminatoria', peso: 0, aceitaParcial: false, rotulo: '4.1 Omissão de socorro, desligamento indevido ou falha crítica de segurança', detalhe: 'Qualquer Não Conformidade Grave (NCG) zera automaticamente a nota da monitoria.' }
    ]
  };
}

function aplicarModeloQA190() {
  $('chk-eh-form').checked = true;
  rascunhoForm = criarModeloPadraoQA190();
  $('fb-subtitulo').value = rascunhoForm.subtitulo;
  $('fb-nota-corte').value = rascunhoForm.notaCorte;
  toggleFormBuilder(true);
}

function toggleFormBuilder(ativo) {
  $('form-builder-panel').classList.toggle('hidden', !ativo);
  if (ativo) { ajustarCamposConstrutor(); renderListaBuilderItens(); }
}

function ajustarCamposConstrutor() {
  const calc = $('fb-calculo').value;
  $('wrap-fb-peso').classList.toggle('hidden', calc !== 'ponderado');
  $('wrap-fb-parcial').classList.toggle('hidden', calc !== 'ponderado');
}

function adicionarItemFormulario() {
  const rotulo = $('fb-rotulo').value.trim();
  if (!rotulo) return alert('Informe o enunciado do critério.');
  rascunhoForm.itens.push({
    secao: $('fb-secao').value.trim() || '1. Critérios de Avaliação',
    calculo: $('fb-calculo').value,
    peso: Math.max(1, Number($('fb-peso').value) || 10),
    aceitaParcial: $('fb-parcial').value === 'sim',
    rotulo,
    detalhe: $('fb-detalhe').value.trim()
  });
  $('fb-rotulo').value = ''; $('fb-detalhe').value = '';
  renderListaBuilderItens();
}

function renderListaBuilderItens() {
  const box = $('fb-lista-itens'); box.replaceChildren();
  rascunhoForm.itens.forEach((it, idx) => {
    const div = document.createElement('div'); div.className = 'builder-item';
    const tag = it.calculo === 'eliminatoria' ? 'NCG (Eliminatória)' : (it.calculo === 'texto' ? 'Texto' : `Peso ${it.peso} pts`);
    div.innerHTML = `<span><b>${idx + 1}. [${escapeHtml(it.secao)}]</b> ${escapeHtml(it.rotulo)} <span class="res-badge">${tag}</span></span>`;
    const del = document.createElement('button'); del.type = 'button'; del.className = 'btn btn-xs danger'; del.textContent = '✕';
    del.onclick = () => { rascunhoForm.itens.splice(idx, 1); renderListaBuilderItens(); };
    div.append(del); box.append(div);
  });
}

function renderizarVisualizacao(tituloStr, registro) {
  const corpo = $('corpo'), startBox = $('form-start-screen'), runner = $('form-runner');
  if (registro?.eh_formulario) {
    const cfg = normalizarFormConfig(registro.form_config);
    corpo.classList.add('hidden');
    if (!user) {
      runner.classList.add('hidden'); startBox.classList.remove('hidden');
      startBox.innerHTML = `<h2>${escapeHtml(tituloStr)}</h2><p class="muted">Faça login para aplicar ou visualizar monitorias desta ficha.</p><button type="button" class="btn pri" onclick="abrirAcesso('login')">Entrar</button>`;
      return;
    }
    if (!formIniciado) {
      runner.classList.add('hidden'); startBox.classList.remove('hidden');
      const isQual = ehQualidadeOuGestao();
      const rel = FICHAS.filter(f => f.origem_kind === cur.kind && Number(f.origem_id) === Number(cur.id));
      const visiveis = isQual ? rel : rel.filter(f => norm(f.usuario_email) === norm(user.email) || f.usuario_id === user.id);

      startBox.innerHTML = `
        <span class="res-badge" style="width:max-content">Ficha de Monitoria QA · Meta ${cfg.notaCorte}%</span>
        <h2>${escapeHtml(tituloStr)}</h2>
        <p class="muted">${escapeHtml(cfg.subtitulo)} · ${cfg.itens.length} critério(s)</p>
        ${isQual ? `<div><button type="button" class="btn pri" onclick="iniciarNovaFicha()"><i class="fa-solid fa-play"></i> Aplicar Nova Monitoria</button></div>` : ''}
        <div class="ficha-lista">
          ${visiveis.map(fc => {
            const nota = fc.respostas?._notaFinal;
            const protocolo = fc.respostas?._meta?.protocolo ? ` · Prot. ${escapeHtml(fc.respostas._meta.protocolo)}` : '';
            return `
              <div class="ficha-card">
                <div>
                  <b>Operador:</b> ${escapeHtml(fc.usuario_email || '—')}${protocolo} ·
                  <span class="status-pill ${fc.status}">${escapeHtml(fc.status)}</span>
                  ${nota !== undefined ? ` · <b>Nota: ${nota}%</b>` : ''}
                </div>
                <div class="btn-row">
                  <button type="button" class="btn btn-xs pri" onclick="abrirFichaExistente(${fc.id})">Abrir Monitoria</button>
                  ${isQual ? `<button type="button" class="btn btn-xs danger" onclick="excluirFicha(${fc.id})">Excluir</button>` : ''}
                </div>
              </div>`;
          }).join('') || '<p class="muted">Nenhuma monitoria registrada neste modelo ainda.</p>'}
        </div>`;
    } else {
      startBox.classList.add('hidden'); runner.classList.remove('hidden');
      montarMonitoriaQA(tituloStr, cfg);
    }
  } else {
    startBox.classList.add('hidden'); runner.classList.add('hidden'); corpo.classList.remove('hidden');
    corpo.innerHTML = (registro && !conteudoVazio(registro.conteudo))
      ? sanitizarHtml(registro.conteudo)
      : '<p class="empty">Nenhum conteúdo publicado ainda. Usuários com permissão podem clicar em <b>Editar</b> acima para adicionar.</p>';
  }
}

function iniciarNovaFicha() {
  if (!ehQualidadeOuGestao()) return alert('Apenas Qualidade ou Gestão podem aplicar monitorias.');
  fichaAtivaId = null;
  respostasRascunho = {
    _destinatarioEmail: '',
    _status: 'rascunho',
    _meta: { protocolo: '', dataChamada: hojeISO(), turno: '', canal: '190 - Emergência' },
    _itens: {},
    _feedbackGeral: '',
    _contestacao: '',
    _vistoUsuario: null,
    _notaFinal: 100
  };
  formIniciado = true;
  reabrirAtualSemLimpar();
}

function abrirFichaExistente(id) {
  const fc = FICHAS.find(x => Number(x.id) === Number(id)); if (!fc) return;
  fichaAtivaId = fc.id;
  const r = fc.respostas || {};
  respostasRascunho = {
    ...r,
    _destinatarioEmail: fc.usuario_email || '',
    _status: fc.status || 'enviada',
    _meta: { protocolo: '', dataChamada: hojeISO(), turno: '', canal: '190 - Emergência', ...(r._meta || {}) },
    _itens: r._itens || {}
  };
  formIniciado = true;
  reabrirAtualSemLimpar();
}

async function excluirFicha(id) {
  if (!ehQualidadeOuGestao() || !confirm('Excluir esta monitoria permanentemente?')) return;
  await sb.from('FICHAS_PREENCHIDAS').delete().eq('id', id);
  fichaAtivaId = null; formIniciado = false;
  await carregarFichasPreenchidas(); uiPermissoes();
  if (!$('central-fichas').classList.contains('hidden')) abrirCentralFichas();
  else reabrirAtualSemLimpar();
}

function montarMonitoriaQA(tituloStr, cfg) {
  const runner = $('form-runner'); runner.replaceChildren();
  const isQual = ehQualidadeOuGestao();
  const meta = respostasRascunho._meta || {};

  const sheet = document.createElement('div');
  sheet.className = 'qa-sheet';
  sheet.style.setProperty('--f-header', cfg.headerCor);
  sheet.style.setProperty('--f-accent', cfg.accentCor);

  sheet.innerHTML = `
    <div class="qa-banner">
      <div>
        <h2>${escapeHtml(tituloStr)}</h2>
        <p>${escapeHtml(cfg.subtitulo)} · Meta de aprovação: <b>${cfg.notaCorte}%</b></p>
      </div>
      <span class="status-pill ${respostasRascunho._status}">${escapeHtml(respostasRascunho._status || 'rascunho')}</span>
    </div>

    <div class="qa-score-hud" id="qa-score-hud">
      <div class="qa-hud-box">
        <small>Score Final</small>
        <div class="qa-hud-val" id="qa-hud-nota">100%</div>
      </div>
      <div class="qa-hud-box">
        <small>Pontos Obtidos / Aplicáveis</small>
        <div class="qa-hud-val" id="qa-hud-pts" style="font-size:16px">0 / 0 pts</div>
      </div>
      <div class="qa-hud-box">
        <small>Resultado / Status QA</small>
        <div class="qa-hud-val" id="qa-hud-status" style="font-size:15px">CONFORME</div>
      </div>
    </div>

    <div class="qa-meta-grid">
      <label class="qa-meta-field">E-mail do Operador Avaliado *
        <input type="email" id="fc-dest-email" placeholder="operador@copom.pr.gov.br" value="${escapeHtml(respostasRascunho._destinatarioEmail || '')}" ${isQual ? '' : 'disabled'}>
      </label>
      <label class="qa-meta-field">Protocolo CAD / Ocorrência
        <input type="text" id="qa-meta-protocolo" placeholder="Ex.: 2026-0014892" value="${escapeHtml(meta.protocolo || '')}" ${isQual ? '' : 'disabled'}>
      </label>
      <label class="qa-meta-field">Data da Chamada
        <input type="date" id="qa-meta-data" value="${escapeHtml(meta.dataChamada || hojeISO())}" ${isQual ? '' : 'disabled'}>
      </label>
      <label class="qa-meta-field">Equipe / Turno
        <input type="text" id="qa-meta-turno" placeholder="Ex.: Delta / Noite" value="${escapeHtml(meta.turno || '')}" ${isQual ? '' : 'disabled'}>
      </label>
    </div>
  `;

  /* Agrupa critérios por Pilar / Seção */
  const pilares = new Map();
  cfg.itens.forEach((it, idx) => {
    const sec = it.secao || '1. Critérios de Avaliação';
    if (!pilares.has(sec)) pilares.set(sec, []);
    pilares.get(sec).push({ ...it, _idx: idx });
  });

  pilares.forEach((itens, secNome) => {
    const pilarEl = document.createElement('div');
    pilarEl.className = 'qa-pilar';
    pilarEl.innerHTML = `<div class="qa-pilar-head"><span>${escapeHtml(secNome)}</span><span class="qa-pilar-sub" id="pilar-sub-${secNome.replace(/\W+/g, '_')}"></span></div>`;

    itens.forEach(it => {
      const k = `q_${it._idx}`;
      const salvo = respostasRascunho._itens?.[k] || {};
      const row = document.createElement('div');
      row.className = 'qa-crit-row';
      row.dataset.qKey = k;
      row.dataset.calculo = it.calculo;
      row.dataset.peso = String(it.peso || 0);

      if (it.calculo === 'texto') {
        row.innerHTML = `
          <div class="qa-crit-title">${escapeHtml(it.rotulo)}</div>
          ${it.detalhe ? `<div class="qa-crit-guide">${escapeHtml(it.detalhe)}</div>` : ''}
          <input type="text" class="qa-obs-input" data-field="obs" placeholder="Registre aqui..." value="${escapeHtml(salvo.obs || '')}" ${isQual ? '' : 'disabled'}>
        `;
      } else {
        const isNcg = it.calculo === 'eliminatoria';
        const valAtual = salvo.valor || (isNcg ? 'NCG_NAO' : 'C');
        const opcoes = isNcg
          ? [
              { val: 'NCG_NAO', label: 'Sem Falha Grave' },
              { val: 'NCG_SIM', label: 'NCG — Falha Grave (Zera)' }
            ]
          : [
              { val: 'C', label: 'Conforme (100%)' },
              ...(it.aceitaParcial ? [{ val: 'PC', label: 'Parcial (50%)' }] : []),
              { val: 'NC', label: 'Não Conforme (0%)' },
              { val: 'NA', label: 'N/A' }
            ];

        row.innerHTML = `
          <div class="qa-crit-top">
            <div class="qa-crit-info">
              <div class="qa-crit-title">
                ${escapeHtml(it.rotulo)}
                <span class="qa-weight-tag ${isNcg ? 'ncg' : ''}">${isNcg ? 'ELIMINATÓRIA (NCG)' : `${it.peso} pts`}</span>
              </div>
              ${it.detalhe ? `<div class="qa-crit-guide">${escapeHtml(it.detalhe)}</div>` : ''}
            </div>
            <div class="qa-segmented" role="group">
              ${opcoes.map(op => `
                <button type="button" class="qa-seg-btn ${valAtual === op.val ? 'active' : ''}"
                  data-val="${op.val}" ${isQual ? '' : 'disabled'}>${op.label}</button>
              `).join('')}
            </div>
          </div>
          <input type="text" class="qa-obs-input" data-field="obs"
            placeholder="Evidência / minuto da gravação / orientação de melhoria (opcional)..."
            value="${escapeHtml(salvo.obs || '')}" ${isQual ? '' : 'disabled'}>
        `;

        if (isQual) {
          row.querySelectorAll('.qa-seg-btn').forEach(btn => {
            btn.onclick = () => {
              row.querySelectorAll('.qa-seg-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              recalcularMonitoriaQA(cfg.notaCorte);
            };
          });
        }
      }
      pilarEl.append(row);
    });
    sheet.append(pilarEl);
  });

  const fbBox = document.createElement('div');
  fbBox.className = 'qa-feedback-box';
  fbBox.innerHTML = `
    <div><b><i class="fa-solid fa-comment-dots"></i> Parecer Geral e Plano de Ação (Feedback da Qualidade)</b></div>
    <textarea id="qa-feedback-geral" placeholder="Pontos fortes, oportunidades de melhoria e orientações ao operador..." ${isQual ? '' : 'disabled'}>${escapeHtml(respostasRascunho._feedbackGeral || '')}</textarea>
    <div style="margin-top:6px">
      <b><i class="fa-solid fa-gavel"></i> Ciência / Contestação do Operador</b>
      ${respostasRascunho._vistoUsuario ? `<span class="status-pill finalizada" style="margin-left:8px">Visto em ${dataCurta(respostasRascunho._vistoUsuario.data)}</span>` : ''}
    </div>
    <input type="text" class="qa-obs-input" id="fc-contestacao-texto"
      value="${escapeHtml(respostasRascunho._contestacao || '')}"
      placeholder="Caso discorde de algum apontamento, descreva sua justificativa aqui para revisão...">
  `;
  sheet.append(fbBox);

  const bar = document.createElement('div');
  bar.className = 'qa-actions-bar';
  if (isQual) {
    bar.innerHTML = `
      <button type="button" class="btn" onclick="persistirFicha('rascunho', ${cfg.notaCorte})"><i class="fa-solid fa-floppy-disk"></i> Salvar rascunho</button>
      <button type="button" class="btn pri" onclick="persistirFicha('enviada', ${cfg.notaCorte})"><i class="fa-solid fa-paper-plane"></i> Enviar ao operador</button>
      <button type="button" class="btn ok" onclick="persistirFicha('finalizada', ${cfg.notaCorte})"><i class="fa-solid fa-check"></i> Finalizar monitoria</button>
      <button type="button" class="btn" onclick="formIniciado=false;reabrirAtualSemLimpar()">Voltar</button>
    `;
  } else {
    bar.innerHTML = `
      <button type="button" class="btn ok" onclick="aceitarResultadoQualidade()"><i class="fa-solid fa-check-double"></i> Dar Ciência / Aceitar Nota</button>
      <button type="button" class="btn warn" onclick="contestarResultadoQualidade()"><i class="fa-solid fa-scale-balanced"></i> Contestar Apontamento</button>
      <button type="button" class="btn" onclick="formIniciado=false;reabrirAtualSemLimpar()">Voltar</button>
    `;
  }
  sheet.append(bar);
  runner.append(sheet);
  recalcularMonitoriaQA(cfg.notaCorte);
}

function recalcularMonitoriaQA(notaCorte = 85) {
  const runner = $('form-runner'); if (!runner) return 0;
  let pontosObtidos = 0, pontosAplicaveis = 0, ncgHit = false;

  runner.querySelectorAll('.qa-crit-row').forEach(row => {
    const calc = row.dataset.calculo;
    const peso = parseFloat(row.dataset.peso || '0');
    const activeBtn = row.querySelector('.qa-seg-btn.active');
    const val = activeBtn?.dataset.val || '';

    row.classList.remove('is-nc', 'is-ncg-hit');
    if (calc === 'eliminatoria') {
      if (val === 'NCG_SIM') { ncgHit = true; row.classList.add('is-ncg-hit'); }
    } else if (calc === 'ponderado') {
      if (val === 'NA') return;
      pontosAplicaveis += peso;
      if (val === 'C') pontosObtidos += peso;
      else if (val === 'PC') { pontosObtidos += peso * 0.5; row.classList.add('is-nc'); }
      else if (val === 'NC') { row.classList.add('is-nc'); }
    }
  });

  const nota = ncgHit ? 0 : (pontosAplicaveis > 0 ? Math.round((pontosObtidos / pontosAplicaveis) * 1000) / 10 : 100);
  const aprovado = !ncgHit && nota >= notaCorte;

  const hud = $('qa-score-hud');
  if (hud) hud.classList.toggle('ncg-alert', ncgHit);
  if ($('qa-hud-nota')) {
    $('qa-hud-nota').textContent = `${nota}%`;
    $('qa-hud-nota').className = 'qa-hud-val ' + (aprovado ? 'pass' : 'fail');
  }
  if ($('qa-hud-pts')) $('qa-hud-pts').textContent = `${pontosObtidos} / ${pontosAplicaveis} pts`;
  if ($('qa-hud-status')) {
    $('qa-hud-status').textContent = ncgHit ? 'ZERADA (FALHA GRAVE NCG)' : (aprovado ? `APROVADO (≥ ${notaCorte}%)` : `ABAIXO DA META (< ${notaCorte}%)`);
    $('qa-hud-status').className = 'qa-hud-val ' + (aprovado ? 'pass' : 'fail');
  }
  return nota;
}

function coletarDadosMonitoriaQA() {
  const runner = $('form-runner');
  const itens = {};
  runner.querySelectorAll('.qa-crit-row').forEach(row => {
    const k = row.dataset.qKey;
    const activeBtn = row.querySelector('.qa-seg-btn.active');
    const obs = row.querySelector('[data-field="obs"]')?.value || '';
    itens[k] = { valor: activeBtn?.dataset.val || '', obs };
  });
  return {
    _meta: {
      protocolo: $('qa-meta-protocolo')?.value.trim() || '',
      dataChamada: $('qa-meta-data')?.value || hojeISO(),
      turno: $('qa-meta-turno')?.value.trim() || ''
    },
    _itens: itens,
    _feedbackGeral: $('qa-feedback-geral')?.value.trim() || ''
  };
}

async function persistirFicha(status, notaCorte = 85) {
  if (!ehQualidadeOuGestao()) return;
  const email = $('fc-dest-email')?.value.trim();
  if (!email) return alert('Informe o e-mail do operador avaliado.');
  const nota = recalcularMonitoriaQA(notaCorte);
  const dados = coletarDadosMonitoriaQA();
  const respostas = {
    ...dados,
    _notaFinal: nota,
    _contestacao: $('fc-contestacao-texto')?.value.trim() || '',
    _vistoUsuario: respostasRascunho._vistoUsuario || null
  };
  const tituloForm = cur.kind === 'natureza' ? N.find(x => x.id === cur.id)?.natureza : T.find(x => x.id === cur.id)?.titulo;

  if (fichaAtivaId) {
    await sb.from('FICHAS_PREENCHIDAS').update({
      usuario_email: email, avaliador_email: user.email, status, respostas, updated_at: new Date().toISOString()
    }).eq('id', fichaAtivaId);
  } else {
    const { data } = await sb.from('FICHAS_PREENCHIDAS').insert([{
      origem_kind: cur.kind, origem_id: cur.id, titulo_formulario: tituloForm,
      usuario_email: email, avaliador_email: user.email, status, respostas
    }]).select().single();
    if (data) fichaAtivaId = data.id;
  }
  await carregarFichasPreenchidas();
  uiPermissoes();
  alert(`Monitoria salva (${status.toUpperCase()}) · Score Final: ${nota}%`);
}

async function aceitarResultadoQualidade() {
  if (!fichaAtivaId) return;
  const fc = FICHAS.find(x => Number(x.id) === Number(fichaAtivaId));
  const respostas = { ...(fc.respostas || {}), _vistoUsuario: { por: user.email, data: new Date().toISOString() }, _contestacao: '' };
  await sb.from('FICHAS_PREENCHIDAS').update({ usuario_id: user.id, status: 'finalizada', respostas, updated_at: new Date().toISOString() }).eq('id', fichaAtivaId);
  await carregarFichasPreenchidas(); uiPermissoes(); abrirFichaExistente(fichaAtivaId);
  alert('Ciência / visto registrado com sucesso!');
}

async function contestarResultadoQualidade() {
  const motivo = $('fc-contestacao-texto')?.value.trim();
  if (!motivo) return alert('Escreva o motivo da contestação antes de enviar.');
  const fc = FICHAS.find(x => Number(x.id) === Number(fichaAtivaId));
  const respostas = { ...(fc.respostas || {}), _contestacao: motivo };
  await sb.from('FICHAS_PREENCHIDAS').update({ usuario_id: user.id, status: 'contestada', respostas, updated_at: new Date().toISOString() }).eq('id', fichaAtivaId);
  await carregarFichasPreenchidas(); uiPermissoes(); abrirFichaExistente(fichaAtivaId);
  alert('Contestação enviada para revisão da Qualidade.');
}

/* ===== CENTRAL DE QUALIDADE (DASHBOARD + HISTÓRICO) ===== */
function abrirCentralFichas() {
  if (!user) return abrirAcesso('login');
  esconderSecoes();
  $('central-fichas').classList.remove('hidden');
  fecharDrawerMobile();

  const isQual = ehQualidadeOuGestao();
  const lista = isQual ? FICHAS : minhasFichasUsuario();
  const notas = lista.map(f => Number(f.respostas?._notaFinal)).filter(n => !isNaN(n));
  const media = notas.length ? (notas.reduce((a, b) => a + b, 0) / notas.length).toFixed(1) + '%' : '—';
  const contestadas = lista.filter(f => f.status === 'contestada').length;
  const pendentesVisto = lista.filter(f => f.status === 'enviada' && !f.respostas?._vistoUsuario).length;

  $('central-conteudo').innerHTML = `
    <div class="central-head">
      <div><span class="res-badge">Gestão de Qualidade (QA)</span><h2>${isQual ? 'Central de Monitorias de Qualidade' : 'Minhas Monitorias Recebidas'}</h2></div>
      <div class="btn-row">
        ${isQual ? `<button type="button" class="btn pri" onclick="abrirNovoTopico()"><i class="fa-solid fa-plus"></i> Nova Ficha QA</button>` : ''}
        <button type="button" class="btn" onclick="voltarInicio()"><i class="fa-solid fa-house"></i> Início</button>
      </div>
    </div>

    <div class="qa-kpi-grid">
      <div class="qa-kpi"><small>Total de Monitorias</small><b>${lista.length}</b></div>
      <div class="qa-kpi"><small>Média Geral</small><b>${media}</b></div>
      <div class="qa-kpi"><small>Aguardando Visto</small><b>${pendentesVisto}</b></div>
      <div class="qa-kpi"><small>Contestadas</small><b style="color:${contestadas ? '#dc2626' : 'inherit'}">${contestadas}</b></div>
    </div>

    <div class="central-table-wrap">
      <table class="central-table">
        <thead><tr><th>Ficha / Natureza</th><th>Operador</th><th>Protocolo</th><th>Nota</th><th>Status</th><th>Ações</th></tr></thead>
        <tbody>
          ${lista.map(fc => `
            <tr>
              <td><b>${escapeHtml(fc.titulo_formulario)}</b><div class="muted">Avaliador: ${escapeHtml(fc.avaliador_email || '—')} · ${dataCurta(fc.updated_at || fc.created_at)}</div></td>
              <td>${escapeHtml(fc.usuario_email || '—')}</td>
              <td>${escapeHtml(fc.respostas?._meta?.protocolo || '—')}</td>
              <td><b>${fc.respostas?._notaFinal !== undefined ? fc.respostas._notaFinal + '%' : '—'}</b></td>
              <td><span class="status-pill ${fc.status}">${escapeHtml(fc.status)}</span></td>
              <td>
                <div class="btn-row">
                  <button type="button" class="btn btn-xs pri" onclick="abrirFichaDeCentral(${fc.id})">Abrir</button>
                  ${isQual ? `<button type="button" class="btn btn-xs danger" onclick="excluirFicha(${fc.id})">Excluir</button>` : ''}
                </div>
              </td>
            </tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma monitoria registrada.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

function abrirFichaDeCentral(id) {
  const fc = FICHAS.find(x => Number(x.id) === Number(id)); if (!fc) return;
  fichaAtivaId = fc.id;
  const r = fc.respostas || {};
  respostasRascunho = {
    ...r,
    _destinatarioEmail: fc.usuario_email || '',
    _status: fc.status,
    _meta: { protocolo: '', dataChamada: hojeISO(), turno: '', ...(r._meta || {}) },
    _itens: r._itens || {}
  };
  formIniciado = true;
  fc.origem_kind === 'natureza' ? selecionarNatureza(Number(fc.origem_id), true) : selecionarTopico(Number(fc.origem_id), true);
}

/* ===== INICIALIZAÇÃO ===== */
sb.auth.onAuthStateChange((_ev, sess) => carregarPapel(sess?.user || null));
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  await carregarPapel(session?.user || null);
  await carregarDados();
})();

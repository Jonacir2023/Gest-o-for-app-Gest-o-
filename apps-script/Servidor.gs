/**
 * GESTÃO GRANSUL · Servidor (Apps Script, web app)
 * Arquivo "Servidor.gs" do mesmo projeto do Codigo.gs.
 *
 * Publicação: Implantar > Nova implantação > Tipo: App da Web
 *   Executar como: Eu (jonacircazelli@gmail.com)
 *   Quem tem acesso: Qualquer pessoa com conta Google
 * Quem entra de fato é só quem estiver na aba "usuarios" com ativo = TRUE.
 */

const FUSO = 'America/Sao_Paulo';
const PERFIS_RDO = ['apontador', 'encarregado', 'engenheiro', 'gerente'];
const PERFIS_GERENCIA = ['gerente'];
const MOTIVO_QUEBRA = 'equipamento_parado';
const MANUT_TIPOS = ['Preventiva', 'Lavação', 'Outra manutenção programada'];
/** false = RDO fora do prazo só é marcado (atrasado). true = RDO trava entre TRAVA_INICIO_H e TRAVA_FIM_H do dia seguinte. Decisão em aberto. */
const TRAVA_RDO_APOS_PRAZO = false;
const TRAVA_INICIO_H = 6;
const TRAVA_FIM_H = 8;

/** Dentro da janela de trava: de 06h a 08h do dia seguinte ao RDO (horário de Brasília). */
function dentroJanelaTrava_(agora, limite) {
  const inicio = limite.getTime();
  const fim = inicio + (TRAVA_FIM_H - TRAVA_INICIO_H) * 3600 * 1000;
  return agora.getTime() >= inicio && agora.getTime() < fim;
}

/* ---------------- Entrada do web app ---------------- */

function doGet() {
  const usuario = usuarioAtual_();
  const t = HtmlService.createTemplateFromFile('Index');
  t.usuario = usuario;
  return t.evaluate()
    .setTitle('Gestão GranSul')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ---------------- Usuário e permissão ---------------- */

function usuarioAtual_() {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email) return null;
  const linha = lerAba_('usuarios').find((x) => String(x.email || '').trim().toLowerCase() === email && ativo_(x.ativo));
  if (!linha) return null;
  return { email: email, nome: String(linha.nome || email), perfil: String(linha.perfil || '').toLowerCase() };
}

function exigirUsuario_(perfisPermitidos) {
  const u = usuarioAtual_();
  if (!u) throw new Error('Acesso não autorizado. Peça ao gerente para cadastrar seu e-mail.');
  if (perfisPermitidos && perfisPermitidos.indexOf(u.perfil) === -1) {
    throw new Error('Seu perfil (' + u.perfil + ') não pode fazer esta ação.');
  }
  return u;
}

/** Chamado pela tela para saber quem está logado. */
function dadosSessao() {
  return usuarioAtual_();
}

/* ---------------- Base de cadastros (carregada uma vez pela tela) ---------------- */

function carregarBase() {
  exigirUsuario_(PERFIS_RDO.concat(['lider']));
  const motivos = lerAba_('motivos_justificativa');
  const colaboradores = lerAba_('colaboradores').filter((c) => !c.inativo_em);
  return {
    obras: lerAba_('projetos').map((p) => ({ id: p.id, nome: p.nome })),
    locais: lerAba_('locais').map((l) => ({ id: l.id, nome: l.nome, projeto_id: l.projeto_id })).sort(comparaNome_),
    colaboradores: colaboradores.map((c) => ({ id: c.id, nome: c.nome, funcao: c.funcao, categoria: c.categoria, grupo_terceiro: c.grupo_terceiro || '', apto: ativo_(c.apto_rdo) })),
    responsaveis: colaboradores.filter((c) => ativo_(c.apto_rdo)).map((c) => ({ id: c.id, nome: c.nome })),
    // descricao (marca) + modelo, para mostrar no RDO
    equipamentos: lerAba_('equipamentos').filter((e) => !e.baixa_em).map((e) => ({
      id: e.id, codigo: e.codigo, descricao: [e.especificacao, e.descricao, e.modelo].filter(Boolean).join(' '), tipo: e.tipo,
      operador: (colaboradores.find((c) => c.id === e.operador_id) || {}).nome || '',
    })),
    // Operadores e motoristas vêm do efetivo, pela função (começa com "Operador" ou "Motorista")
    // Dirigir (Leve/Pesado): qualquer pessoa com CNH e direção defensiva em dia. Operar (Equipamento): função "Operador …".
    operadores: colaboradores.map((c) => ({
      id: c.id, nome: c.nome, funcao: c.funcao,
      podeOperar: classeFuncao_(c.funcao) === 'operador', podeDirigir: motoristaApto_(c),
      podeDirigirPesado: classeFuncao_(c.funcao) === 'motorista' && motoristaApto_(c),
    }))
      .filter((o) => o.podeOperar || o.podeDirigir).sort(comparaNome_),
    motivos: {
      dia_sem_execucao: motivos.filter((m) => m.tipo === 'dia_sem_execucao').map((m) => ({ id: m.id, descricao: m.descricao })),
      equipamento_parado: motivos.filter((m) => m.tipo === MOTIVO_QUEBRA).map((m) => ({ id: m.id, descricao: m.descricao })),
      atividade_paralisada: motivos.filter((m) => m.tipo === 'atividade_paralisada').map((m) => ({ id: m.id, descricao: m.descricao })),
    },
    atividades: lerAba_('atividades_padrao').map((a) => ({ id: a.id, nome: a.nome, unidade_id: a.unidade_id || '' })).sort(comparaNome_),
    unidades: lerAba_('unidades_medida').map((u) => ({ id: u.id, sigla: u.sigla })).sort((a, b) => comparaNome_({ nome: a.sigla }, { nome: b.sigla })),
    manutencao: MANUT_TIPOS,
    limiteRdo: 'Lançamento até 06h do dia seguinte',
  };
}

/* ---------------- RDO ---------------- */

/** Lista os RDOs vigentes (não substituídos), mais recentes primeiro. */
function listarRdos() {
  exigirUsuario_(PERFIS_RDO);
  return lerAba_('rdo')
    .filter((r) => !r.substituido_por)
    .map((r) => ({
      id: r.id,
      data: isoData_(r.data),
      local_id: r.local_id,
      local: r.frente,
      responsavel: r.encarregado,
      criador: r.apontador,
      atrasado: ativo_(r.atrasado),
      lancado_em: textoData_(r.lancado_em),
    }))
    .sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
}

/** RDO completo para reabrir na tela (efetivo, equipamentos, atividades, eventos). Sem objetos Date no retorno. */
function detalheRdo(id) {
  exigirUsuario_(PERFIS_RDO);
  const r = lerAba_('rdo').find((x) => x.id === id);
  if (!r) throw new Error('RDO não encontrado.');
  const motivos = lerAba_('motivos_justificativa');
  const locais = lerAba_('locais');
  const unidades = lerAba_('unidades_medida');
  const equipamentos = lerAba_('equipamentos');
  const pessoas = lerAba_('colaboradores');
  const nome = (lista, chave, campo) => (lista.find((x) => x.id === chave) || {})[campo] || '';
  const hora = (v) => (v instanceof Date ? Utilities.formatDate(v, FUSO, 'HH:mm') : String(v || ''));
  const num = (v) => (v === '' || v === null || v === undefined ? '' : String(v));
  const tempo = (s) => ({
    clima: String(r['clima_' + s] || ''), operacao: String(r['operacao_' + s] || ''),
    motivo: nome(motivos, r['motivo_' + s + '_id'], 'descricao'), mm: num(r['chuva_mm_' + s]),
    ini: hora(r['chuva_inicio_' + s]), fim: hora(r['chuva_fim_' + s]),
  });
  return {
    id: r.id, data: isoData_(r.data), obra_id: r.projeto_id, local: r.frente || nome(locais, r.local_id, 'nome'),
    descricao_local: String(r.local_descricao || ''), responsavel: String(r.encarregado || ''), criador: String(r.apontador || ''),
    lancado_por: String(r.lancado_por || ''), lancado_em: textoData_(r.lancado_em), atrasado: ativo_(r.atrasado),
    manha: tempo('manha'), tarde: tempo('tarde'), observacoes: String(r.observacoes || ''),
    efetivo: lerAba_('rdo_efetivo').filter((e) => e.rdo_id === id).map((e) => ({
      nome: String(e.colaborador || ''), presente: e.presente === '' ? true : ativo_(e.presente), motivo: String(e.motivo_ausencia || ''),
      setor: String(e.categoria || ''),
      empresa: String(e.grupo_terceiro || (pessoas.find((x) => String(x.nome) === String(e.colaborador)) || {}).grupo_terceiro || ''),
      funcao: String((pessoas.find((x) => String(x.nome) === String(e.colaborador)) || {}).funcao || ''),
    })),
    equipamentos: lerAba_('rdo_equipamentos').filter((q) => q.rdo_id === id).map((q) => {
      const manha = ativo_(q.parado_manha);
      const tarde = ativo_(q.parado_tarde);
      const cad = equipamentos.find((x) => x.id === q.equipamento_id) || equipamentos.find((x) => String(x.codigo) === String(q.equipamento_codigo)) || {};
      return {
        tipo: String(cad.tipo || ''), marca: String(cad.descricao || q.descricao || ''), modelo: String(cad.modelo || ''),
        codigo: String(q.equipamento_codigo || nome(equipamentos, q.equipamento_id, 'codigo')),
        situacao: String(q.status || 'operando'), operador: nome(pessoas, q.operador_id, 'nome') || String(q.operador || ''),
        ini: num(q.medicao_inicial), fim: num(q.medicao_final),
        motivo: q.status === 'parado' ? nome(motivos, q.justificativa_id, 'descricao') : String(q.manutencao_tipo || ''),
        periodo: manha && tarde ? 'ambos' : manha ? 'manha' : tarde ? 'tarde' : '',
      };
    }),
    atividades: lerAba_('rdo_atividades').filter((a) => a.rdo_id === id).map((a) => ({
      local: nome(locais, a.local_id, 'nome'), nome: String(a.atividade || ''), desc: String(a.descricao || ''),
      un: nome(unidades, a.unidade_id, 'sigla'), qtd: num(a.quantidade), par: ativo_(a.paralisada),
      mot: nome(motivos, a.justificativa_id, 'descricao'),
    })),
    eventos: lerAba_('rdo_eventos').filter((v) => v.rdo_id === id).map((v) => ({
      tipo: String(v.tipo || ''), desc: String(v.descricao || ''), prov: String(v.providencias || ''),
    })),
    observacoesLista: (() => { garantirAba_('rdo_observacoes'); return lerAba_('rdo_observacoes').filter((o) => o.rdo_id === id).map((o) => ({
      assunto: String(o.assunto || ''), descricao: String(o.descricao || ''),
    })); })(),
    fotos: (() => { garantirAba_('rdo_fotos'); return lerAba_('rdo_fotos').filter((f) => f.rdo_id === id).map((f) => ({
      id: String(f.id), caminho: String(f.caminho || ''), legenda: String(f.legenda || ''), removida: !!f.removida_em,
    })); })(),
  };
}

/**
 * Grava um RDO completo. Valida as regras e marca "atrasado" após 06h do dia seguinte.
 * Um RDO por data + responsável pelo local + criador: o anterior é APAGADO (com efetivo,
 * equipamentos, atividades, eventos e fotos). O RDO aberto para edição (p.rdo_id_anterior)
 * também é apagado. Responsáveis ou criadores diferentes na mesma data convivem e são
 * somados no relatório do dia (relatorioDiaPdf).
 */
function salvarRdo(p) {
  const usuario = exigirUsuario_(PERFIS_RDO);
  const erro = validarRdo_(p);
  if (erro) throw new Error(erro);

  // Operando: veículo leve e pesado (caminhão) exigem motorista; equipamento exige operador (do efetivo, ativo)
  const pessoasCad = lerAba_('colaboradores').filter((x) => !x.inativo_em);
  const equipamentosCad = lerAba_('equipamentos');
  (p.equipamentos || []).forEach((q) => {
    if (q.situacao !== 'operando') return;
    const eq = equipamentosCad.find((e) => e.id === q.equipamento_id) || {};
    const precisa = classeExigida_(eq.tipo);
    const op = pessoasCad.find((x) => x.id === q.operador_id);
    const erroCondutor = condutorInvalido_(op, precisa);
    if (erroCondutor) throw new Error((eq.codigo || 'Equipamento') + ': ' + erroCondutor);
  });

  // Fotos: as novas vão para o Drive antes de qualquer gravação na planilha
  const mantidas = (p.fotos_mantidas || []).map(String);
  const novas = p.fotos || [];
  if (mantidas.length + novas.length > FOTOS_MAX) throw new Error('No máximo ' + FOTOS_MAX + ' fotos por RDO.');
  const arquivosNovos = novas.map((f, i) => salvarFotoDrive_(f, p, i + 1));

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const agora = new Date();
    const idRdo = Utilities.getUuid();
    const limite = limiteRdo_(p.data);
    const atrasado = agora.getTime() > limite.getTime();
    if (TRAVA_RDO_APOS_PRAZO && dentroJanelaTrava_(agora, limite)) {
      throw new Error('RDO travado entre ' + TRAVA_INICIO_H + 'h e ' + TRAVA_FIM_H + 'h do dia seguinte (período da reunião).');
    }
    const local = lerAba_('locais').find((l) => l.id === p.local_id);

    // Um RDO por local + data + responsável pelo local + criador: o mais antigo sai das telas.
    // O RDO aberto para edição também sai (mesmo com data ou pessoas trocadas).
    // Nada é apagado da planilha: o antigo fica marcado como substituído pelo novo (histórico).
    const apagar = new Set();
    if (p.rdo_id_anterior) apagar.add(String(p.rdo_id_anterior));
    lerAba_('rdo').forEach((r) => {
      if (String(r.local_id) === String(p.local_id) && isoData_(r.data) === p.data
        && String(r.encarregado) === String(p.responsavel) && String(r.apontador) === String(p.criador)) apagar.add(String(r.id));
    });
    garantirAba_('rdo_fotos');
    garantirAba_('rdo_rascunhos');
    const rascunhosMesmaChave = lerAba_('rdo_rascunhos').filter((r) =>
      String(r.local_id) === String(p.local_id) && isoData_(r.data) === p.data
      && String(r.responsavel) === String(p.responsavel) && String(r.criador) === String(p.criador));
    const legendaRascunho = {};
    rascunhosMesmaChave.forEach((r) => {
      (JSON.parse(r.payload).fotos_rascunho || []).forEach((f) => { legendaRascunho[String(f.id)] = f.legenda || ''; });
    });
    const fotosPorId = {};
    lerAba_('rdo_fotos').forEach((f) => { if (!f.removida_em) fotosPorId[String(f.id)] = f; });
    // mantida pode vir de um RDO já enviado (id da linha rdo_fotos) ou de um rascunho (id do arquivo no Drive).
    const fotosMantidas = mantidas.map((id) => fotosPorId[id] || { caminho: id, legenda: legendaRascunho[id] || '' });
    if (apagar.size) apagarRdos_(apagar, idRdo);

    anexarLinhas_('rdo', [{
      id: idRdo,
      data: p.data,
      projeto_id: p.obra_id,
      frente: local ? local.nome : '',
      encarregado: p.responsavel,
      apontador: p.criador,
      lancado_em: agora.toISOString(),
      lancado_por: usuario.email,
      atrasado: atrasado,
      substituido_por: '',
      clima_manha: p.manha.clima || '',
      operacao_manha: p.manha.operacao || '',
      motivo_manha_id: p.manha.motivo_id || '',
      clima_tarde: p.tarde.clima || '',
      operacao_tarde: p.tarde.operacao || '',
      motivo_tarde_id: p.tarde.motivo_id || '',
      local_id: p.local_id,
      local_descricao: p.descricao_local || '',
      observacoes: p.observacoes || '',
      chuva_mm_manha: p.manha.mm || '',
      chuva_mm_tarde: p.tarde.mm || '',
      chuva_inicio_manha: p.manha.ini || '',
      chuva_fim_manha: p.manha.fim || '',
      chuva_inicio_tarde: p.tarde.ini || '',
      chuva_fim_tarde: p.tarde.fim || '',
    }]);

    anexarLinhas_('rdo_efetivo', (p.efetivo || []).map((e) => ({
      id: Utilities.getUuid(), rdo_id: idRdo, colaborador: e.nome, categoria: e.categoria || '',
      presente: e.presente !== false, motivo_ausencia: e.presente === false ? e.motivo : '', grupo_terceiro: e.grupo_terceiro || '',
    })));

    anexarLinhas_('rdo_equipamentos', (p.equipamentos || []).map((q) => {
      const eq = equipamentosCad.find((x) => x.id === q.equipamento_id) || {};
      const operando = q.situacao === 'operando';
      const parado = q.situacao === 'parado';
      return {
        id: Utilities.getUuid(), rdo_id: idRdo, equipamento_codigo: eq.codigo || '', equipamento_id: q.equipamento_id,
        operador: operando ? ((pessoasCad.find((x) => x.id === q.operador_id) || {}).nome || '') : '',
        operador_id: operando ? q.operador_id : '', status: q.situacao,
        medicao_inicial: operando ? q.ini : '', medicao_final: operando ? q.fim : '', horimetro: operando ? q.fim : '',
        justificativa_id: parado ? q.motivo_id : '', manutencao_tipo: q.situacao === 'manutencao' ? q.motivo_texto : '',
        parado_manha: parado && (q.periodo === 'manha' || q.periodo === 'ambos'),
        parado_tarde: parado && (q.periodo === 'tarde' || q.periodo === 'ambos'),
        descricao: q.observacao || '',
      };
    }));

    anexarLinhas_('rdo_atividades', (p.atividades || []).map((a) => ({
      id: Utilities.getUuid(), rdo_id: idRdo, atividade: a.nome, unidade_id: a.unidade_id || '', local_id: a.local_id || '',
      quantidade: a.quantidade || '', paralisada: !!a.paralisada, justificativa_id: a.paralisada ? a.motivo_id : '', descricao: a.descricao || '',
    })));

    anexarLinhas_('rdo_eventos', (p.eventos || []).map((v) => ({
      id: Utilities.getUuid(), rdo_id: idRdo, tipo: v.tipo, descricao: v.descricao, providencias: v.providencias || '', criado_em: agora.toISOString(),
    })));
    garantirAba_('rdo_observacoes');
    anexarLinhas_('rdo_observacoes', (p.observacoes_lista || []).map((o) => ({
      id: Utilities.getUuid(), rdo_id: idRdo, assunto: o.assunto, descricao: o.descricao, criado_em: agora.toISOString(),
    })));
    anexarLinhas_('rdo_fotos', fotosMantidas.map((f) => ({
      id: Utilities.getUuid(), rdo_id: idRdo, caminho: f.caminho, legenda: f.legenda || '', criado_em: f.criado_em || agora.toISOString(),
    })).concat(arquivosNovos.map((a) => ({
      id: Utilities.getUuid(), rdo_id: idRdo, caminho: a.id, legenda: a.legenda, criado_em: agora.toISOString(),
    }))));

    // RDO enviado: o rascunho da mesma combinação não serve mais.
    const rascunhosObsoletos = new Set(rascunhosMesmaChave.map((r) => String(r.id)));
    if (rascunhosObsoletos.size) excluirLinhasOnde_('rdo_rascunhos', 'id', rascunhosObsoletos);

    return { id: idRdo, atrasado: atrasado, fotos: fotosMantidas.length + arquivosNovos.length };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Salva (ou atualiza) o rascunho do RDO em andamento, para não perder dados ao pausar o lançamento.
 * Um rascunho por local + data + responsável + criador, igual à regra do RDO enviado. Nada é apagado:
 * o rascunho anterior da mesma combinação recebe excluido_em e um novo é gravado.
 * Fotos novas já vão para o Drive (como no envio final); a planilha guarda só o id do arquivo.
 */
function salvarRascunho(p) {
  const usuario = exigirUsuario_(PERFIS_RDO);
  if (!p.local_id || !p.data) throw new Error('Escolha obra, local e data antes de salvar o rascunho.');
  garantirAba_('rdo_rascunhos');

  const chave = {
    local_id: String(p.local_id), data: p.data,
    responsavel: String(p.responsavel || ''), criador: String(p.criador || usuario.email),
  };
  const existentes = lerAba_('rdo_rascunhos').filter((r) =>
    String(r.local_id) === chave.local_id && isoData_(r.data) === chave.data
    && String(r.responsavel) === chave.responsavel && String(r.criador) === chave.criador);
  const rascunhoAnterior = existentes.length ? JSON.parse(existentes[existentes.length - 1].payload) : null;
  const legendasAnteriores = {};
  ((rascunhoAnterior && rascunhoAnterior.fotos_rascunho) || []).forEach((f) => { legendasAnteriores[String(f.id)] = f.legenda || ''; });

  garantirAba_('rdo_fotos');
  const fotosDoRdo = {};
  lerAba_('rdo_fotos').forEach((f) => { fotosDoRdo[String(f.id)] = { id: f.caminho, legenda: f.legenda || '' }; });

  const mantidas = (p.fotos_mantidas || []).map(String);
  const novas = p.fotos || [];
  if (mantidas.length + novas.length > FOTOS_MAX) throw new Error('No máximo ' + FOTOS_MAX + ' fotos por RDO.');
  const arquivosNovos = novas.map((f, i) => salvarFotoDrive_(f, p, i + 1));
  // mantida pode vir de um RDO já enviado (id da linha rdo_fotos) ou de um rascunho anterior (id do arquivo no Drive).
  const fotosMantidas = mantidas.map((id) => fotosDoRdo[id] || { id: id, legenda: legendasAnteriores[id] || '' });
  const fotosRascunho = fotosMantidas.concat(arquivosNovos.map((a) => ({ id: a.id, legenda: a.legenda })));

  const corpo = Object.assign({}, p);
  delete corpo.fotos;
  delete corpo.fotos_mantidas;
  corpo.fotos_rascunho = fotosRascunho;
  const json = JSON.stringify(corpo);
  if (json.length > 45000) throw new Error('Rascunho grande demais para salvar. Envie o RDO ou remova alguma foto/observação.');

  const agora = new Date();
  const idsAnteriores = new Set(existentes.map((r) => String(r.id)));
  if (idsAnteriores.size) excluirLinhasOnde_('rdo_rascunhos', 'id', idsAnteriores);
  anexarLinhas_('rdo_rascunhos', [{
    id: Utilities.getUuid(), local_id: chave.local_id, data: chave.data, responsavel: chave.responsavel,
    criador: chave.criador, payload: json, atualizado_em: agora.toISOString(),
  }]);
  return { atualizado_em: textoData_(agora), fotos_rascunho: fotosRascunho };
}

/** Devolve o rascunho salvo para esta combinação (ou null se não houver). */
function buscarRascunho(local_id, data, responsavel, criador) {
  exigirUsuario_(PERFIS_RDO);
  garantirAba_('rdo_rascunhos');
  const lista = lerAba_('rdo_rascunhos').filter((r) =>
    String(r.local_id) === String(local_id) && isoData_(r.data) === data
    && String(r.responsavel) === String(responsavel || '') && String(r.criador) === String(criador || ''));
  if (!lista.length) return null;
  const r = lista.sort((a, b) => String(a.atualizado_em).localeCompare(String(b.atualizado_em))).pop();
  const corpo = JSON.parse(r.payload);
  corpo.atualizado_em = textoData_(new Date(r.atualizado_em));
  return corpo;
}

/** Lista leve de todos os rascunhos de RDO em aberto (um por combinação), para o calendário. */
function listarRascunhos() {
  exigirUsuario_(PERFIS_RDO);
  garantirAba_('rdo_rascunhos');
  const locais = lerAba_('locais');
  const nome = (id) => (locais.find((x) => x.id === id) || {}).nome || '';
  return lerAba_('rdo_rascunhos')
    .map((r) => ({
      id: r.id,
      data: isoData_(r.data),
      local_id: r.local_id,
      local: nome(r.local_id),
      responsavel: r.responsavel,
      criador: r.criador,
      atualizado_em: textoData_(new Date(r.atualizado_em)),
    }))
    .sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
}

function validarRdo_(p) {
  if (!p.obra_id || !p.data || !p.local_id || !p.responsavel || !p.criador) return 'Preencha obra, data, local, responsável e criador.';
  for (const [nome, t] of [['manhã', p.manha], ['tarde', p.tarde]]) {
    if (!t || !t.operacao) return 'Informe a operação da ' + nome + '.';
    if (t.operacao === 'sem_operacao' && !t.motivo_id) return 'Informe o motivo da ' + nome + ' sem operação.';
    if (t.clima === 'chuva') {
      if (t.mm === '' || t.mm === null || t.mm === undefined) return 'Informe os mm de chuva da ' + nome + '.';
      if (!t.ini || !t.fim) return 'Informe início e fim da chuva da ' + nome + '.';
      if (t.fim < t.ini) return 'O fim da chuva da ' + nome + ' não pode ser antes do início.';
    }
  }
  for (const e of (p.efetivo || [])) {
    if (!e.nome) return 'Efetivo: escolha o colaborador em todas as linhas.';
    if (e.presente === false && !e.motivo) return 'Efetivo: informe o motivo da ausência de ' + e.nome + '.';
  }
  for (const q of (p.equipamentos || [])) {
    if (!q.equipamento_id) return 'Equipamento sem código no cadastro.';
    if (q.situacao === 'operando') {
      if (!q.operador_id) return 'Informe o operador ou motorista de cada equipamento que trabalhou.';
      if (q.ini === '' || q.fim === '' || q.ini === null || q.fim === null) return 'Informe a medição inicial e final de cada equipamento que trabalhou.';
      if (Number(q.fim) < Number(q.ini)) return 'A medição final não pode ser menor que a inicial.';
    }
    if (q.situacao === 'parado') {
      if (!q.motivo_id) return 'Informe a justificativa de cada equipamento parado.';
      if (!q.periodo) return 'Informe o período em que cada equipamento parou.';
    }
    if (q.situacao === 'manutencao' && !q.motivo_texto) return 'Informe o tipo de manutenção de cada equipamento em manutenção.';
  }
  for (const a of (p.atividades || [])) {
    if (!a.nome) return 'Escolha a atividade em todas as linhas.';
    if (a.paralisada && !a.motivo_id) return 'Informe o motivo da atividade paralisada.';
  }
  for (const v of (p.eventos || [])) {
    if (['SST', 'MA', 'Q'].indexOf(v.tipo) === -1) return 'Evento com tipo inválido.';
    if (!String(v.descricao || '').trim()) return 'Descreva cada evento.';
  }
  for (const o of (p.observacoes_lista || [])) {
    if (['acertos_acordos', 'detalhes_lembrar', 'kpi', 'outro'].indexOf(o.assunto) === -1) return 'Observação com assunto inválido.';
    if (!String(o.descricao || '').trim()) return 'Descreva cada observação.';
  }
  return null;
}

/** 06h do dia seguinte ao RDO, no fuso de Brasília. */
function limiteRdo_(dataIso) {
  const [a, m, d] = dataIso.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d + 1, 6, 0, 0));
  const offset = -3; // America/Sao_Paulo (sem horário de verão desde 2019)
  return new Date(dia.getTime() - offset * 3600 * 1000);
}

/* ---------------- Relatório do dia (PDF) ---------------- */

const PASTA_RELATORIOS = 'Gestão GranSul - Relatórios RDO';

/** Soma todos os RDOs de uma data num único PDF A4. Salva no Drive e devolve o arquivo. */
function relatorioDiaPdf(dataIso) {
  const u = exigirUsuario_(PERFIS_RDO);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dataIso || ''))) throw new Error('Informe a data do relatório.');
  const ids = lerAba_('rdo').filter((r) => !r.substituido_por && isoData_(r.data) === dataIso).map((r) => r.id);
  if (!ids.length) throw new Error('Nenhum RDO em ' + dataIso.split('-').reverse().join('/') + '.');
  const lista = ids.map((id) => detalheRdo(id)).sort((a, b) => a.local.localeCompare(b.local, 'pt-BR'));
  const projeto = lerAba_('projetos').find((x) => x.id === lista[0].obra_id) || {};
  const semana = semanaDe_(dataIso);
  const mes = dataIso.slice(0, 8) + '01';
  const html = montarHtmlRelatorio_(dataIso, lista, {
    obra: String(projeto.nome || ''), cliente: String(projeto.cliente || ''), quem: u.nome, numero: numeroRdo_(dataIso),
    semana: resumoPeriodo_(semana, dataIso, somaDias_(semana, 6)),
    mes: resumoPeriodo_(mes, dataIso, ultimoDiaMes_(dataIso)),
    total: resumoPeriodo_('1900-01-01', dataIso, dataIso),
    checkin: lerAba_('checkin_itens').filter((x) => x.status === 'a_fazer' || x.status === 'fazendo')
      .map((x) => ({ assunto: String(x.assunto || ''), descricao: String(x.descricao || ''), responsavel: String(x.responsavel || ''),
        area: String(x.area || ''), prioridade: String(x.prioridade || ''), prazo: isoData_(x.prazo_atual), status: String(x.status),
        atencao: ativo_(x.atencao_especial) }))
      .sort((a, b) => (a.status === b.status ? 0 : a.status === 'fazendo' ? -1 : 1) || String(a.prazo || '9').localeCompare(String(b.prazo || '9'))),
    fotos: lista.reduce((t, r) => t.concat((r.fotos || []).filter((f) => !f.removida)
      .map((f) => ({ local: r.local, legenda: f.legenda, base64: fotoBase64_(f.caminho) }))), []).filter((f) => f.base64),
  });
  const nome = nomeRdo_(dataIso) + '.pdf';
  const blob = HtmlService.createHtmlOutput(html).getAs('application/pdf').setName(nome);
  const pasta = pastaRelatorios_();
  const antigos = pasta.getFilesByName(nome);
  while (antigos.hasNext()) antigos.next().setTrashed(true);
  const arquivo = pasta.createFile(blob);
  return { nome: nome, url: arquivo.getUrl(), base64: Utilities.base64Encode(blob.getBytes()), rdos: lista.length };
}

function pastaRelatorios_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PASTA_RELATORIOS_ID');
  if (id) {
    try { const p = DriveApp.getFolderById(id); if (!p.isTrashed()) return p; } catch (e) { /* recria abaixo */ }
  }
  const it = DriveApp.getFoldersByName(PASTA_RELATORIOS);
  const pasta = it.hasNext() ? it.next() : DriveApp.createFolder(PASTA_RELATORIOS);
  props.setProperty('PASTA_RELATORIOS_ID', pasta.getId());
  return pasta;
}

/** Rode uma vez no editor para autorizar o acesso ao Drive (gravação dos PDFs). */
function autorizarDrive() {
  pastaRelatorios_();
}

/** Nº do RDO: dias desde 26/11/2026 (= RDO 01). Mesma regra de numeroRdo no Index.html. */
const RDO_ANCORA_ISO = '2026-11-26';
function numeroRdo_(iso) {
  const p = (x) => { const [y, m, d] = x.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const n = Math.round((p(iso) - p(RDO_ANCORA_ISO)) / 86400000) + 1;
  return n > 0 ? String(n).padStart(2, '0') : '—';
}
/** "RDO 01" (ou "RDO 24-11-2026" antes do início da numeração): nome dos arquivos no Drive. */
function nomeRdo_(iso) {
  const n = numeroRdo_(iso);
  return 'RDO ' + (n !== '—' ? n : iso.split('-').reverse().join('-'));
}
function somaDias_(iso, dias) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}
/** Segunda-feira da semana da data. */
function semanaDe_(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return somaDias_(iso, -((dow + 6) % 7));
}
function ultimoDiaMes_(iso) {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Totais de um período (até a data do relatório): dias com RDO, efetivo médio por dia e serviços somados. */
function resumoPeriodo_(ini, ate, fimPeriodo) {
  const dataDe = {};
  lerAba_('rdo').forEach((r) => {
    const d = isoData_(r.data);
    if (!r.substituido_por && d >= ini && d <= ate) dataDe[r.id] = d;
  });
  const dias = {};
  Object.keys(dataDe).forEach((id) => { dias[dataDe[id]] = dias[dataDe[id]] || {}; });
  lerAba_('rdo_efetivo').forEach((e) => {
    const d = dataDe[e.rdo_id];
    if (d && (e.presente === '' || ativo_(e.presente))) dias[d][String(e.colaborador)] = 1;
  });
  const nDias = Object.keys(dias).length;
  const pessoasDia = Object.keys(dias).reduce((t, d) => t + Object.keys(dias[d]).length, 0);
  const unidades = lerAba_('unidades_medida');
  const soma = {};
  lerAba_('rdo_atividades').forEach((a) => {
    if (!dataDe[a.rdo_id]) return;
    const q = parseFloat(String(a.quantidade).replace(',', '.'));
    if (isNaN(q)) return;
    const un = String((unidades.find((x) => x.id === a.unidade_id) || {}).sigla || '');
    const k = String(a.atividade || '') + '|' + un;
    soma[k] = (soma[k] || 0) + q;
  });
  const servicos = Object.keys(soma).map((k) => { const [nome, un] = k.split('|'); return { nome: nome, un: un, total: soma[k] }; })
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const primeiro = Object.keys(dias).sort()[0] || ate;
  return { ini: ini, ate: ate, fim: fimPeriodo, primeiro: primeiro, dias: nDias, media: nDias ? Math.round(pessoasDia / nDias) : 0, servicos: servicos };
}

/** Relatório Diário de Obra (PDF A4): todos os RDOs da data num único documento. */
function montarHtmlRelatorio_(dataIso, lista, c) {
  const e = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));
  const br = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const CLIMA = { sol: 'Limpo', nublado: 'Nublado', chuva: 'Chuva' };
  const OPER = { operacao: 'Com operação', sem_operacao: 'Sem operação' };
  const PER = { manha: 'manhã', tarde: 'tarde', ambos: 'manhã e tarde' };
  const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; };
  const fmt = (n) => (n === null ? '—' : String(Math.round(n * 100) / 100).replace('.', ','));
  const uniq = (arr) => arr.filter((x, i) => x && arr.indexOf(x) === i);
  const secao = (t) => '<div class="secao">' + e(t) + '</div>';
  const tabela = (cab, linhas, alinhar, vazio) => '<table class="grade"><tr>' + cab.map((h, i) => '<th class="' + (alinhar[i] || '') + '">' + e(h) + '</th>').join('') + '</tr>'
    + (linhas.length ? linhas.map((l) => '<tr>' + l.map((v, i) => '<td class="' + (alinhar[i] || '') + '">' + v + '</td>').join('') + '</tr>').join('')
      : '<tr><td class="vazio" colspan="' + cab.length + '">' + e(vazio || 'Sem registros') + '</td></tr>') + '</table>';
  const idx = (lbl, val) => '<td><div class="idx"><span>' + e(lbl) + '</span><b>' + e(val) + '</b></div></td>';

  // Efetivo do dia: pessoa presente em qualquer RDO conta uma vez; agrupado por função e empresa
  const pessoas = {};
  lista.forEach((r) => r.efetivo.forEach((p) => {
    if (!pessoas[p.nome]) pessoas[p.nome] = { funcao: p.funcao || p.setor || 'Sem função', empresa: p.empresa || '—', presente: false, motivo: '' };
    pessoas[p.nome].presente = pessoas[p.nome].presente || p.presente;
    if (!p.presente && !pessoas[p.nome].motivo) pessoas[p.nome].motivo = p.motivo;
  }));
  const nomes = Object.keys(pessoas);
  const presentes = nomes.filter((n) => pessoas[n].presente);
  const ausentes = nomes.filter((n) => !pessoas[n].presente).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const grupos = {};
  presentes.forEach((n) => { const k = pessoas[n].funcao + '|' + pessoas[n].empresa; grupos[k] = (grupos[k] || 0) + 1; });
  const linhasEfetivo = Object.keys(grupos).sort((a, b) => a.localeCompare(b, 'pt-BR'))
    .map((k) => { const [f, emp] = k.split('|'); return [e(f), e(emp), String(grupos[k])]; });

  // Atividades
  const atividades = [];
  lista.forEach((r) => r.atividades.forEach((a) => {
    atividades.push([String(atividades.length + 1).padStart(2, '0'),
      e(a.nome) + (a.desc ? '<div class="obs">' + e(a.desc) + '</div>' : ''), e(a.local || r.local),
      a.qtd === '' ? '—' : e(fmt(num(a.qtd)) + (a.un ? ' ' + a.un : '')),
      a.par ? '<span class="chip vermelho">PARALISADA</span>' + (a.mot ? '<div class="obs">' + e(a.mot) + '</div>' : '') : '<span class="chip verde">EXECUTADA</span>']);
  }));
  const paralisadas = lista.reduce((t, r) => t + r.atividades.filter((a) => a.par).length, 0);

  // Máquinas e equipamentos: iguais (tipo, descrição, situação) somados
  const situacao = (q) => (q.situacao === 'operando' ? 'Em operação'
    : q.situacao === 'manutencao' ? 'Manutenção' + (q.motivo ? ' (' + q.motivo + ')' : '')
      : 'Parado (' + (q.motivo || 'sem justificativa') + (q.periodo ? ', ' + (PER[q.periodo] || q.periodo) : '') + ')');
  const eqs = {};
  lista.forEach((r) => r.equipamentos.forEach((q) => {
    const desc = [q.codigo, [q.marca, q.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' – ');
    const k = [q.tipo || '—', desc, situacao(q)].join('|');
    eqs[k] = eqs[k] || { n: 0, horas: 0, temHoras: false };
    eqs[k].n += 1;
    const ini = num(q.ini); const fim = num(q.fim);
    if (q.situacao === 'operando' && ini !== null && fim !== null && fim >= ini) { eqs[k].horas += fim - ini; eqs[k].temHoras = true; }
  }));
  const linhasEq = Object.keys(eqs).sort((a, b) => a.localeCompare(b, 'pt-BR')).map((k) => {
    const [tipo, desc, sit] = k.split('|');
    return [e(tipo), e(desc), e(sit), eqs[k].temHoras ? fmt(eqs[k].horas) + ' h' : '—', eqs[k].n + ' un.'];
  });
  const parados = lista.reduce((t, r) => t + r.equipamentos.filter((q) => q.situacao !== 'operando').length, 0);
  const nEquip = lista.reduce((t, r) => t + r.equipamentos.length, 0);

  const eventos = [];
  lista.forEach((r) => r.eventos.forEach((v) => eventos.push([e(v.tipo), e(r.local), e(v.desc), e(v.prov || '—')])));
  const chuva = lista.reduce((t, r) => t + (num(r.manha.mm) || 0) + (num(r.tarde.mm) || 0), 0);

  const ASSUNTO_OBS = { acertos_acordos: 'Acerto/acordo', detalhes_lembrar: 'Detalhe a lembrar', kpi: 'KPI adquirido', outro: 'Outro' };
  const observacoes = [];
  lista.forEach((r) => (r.observacoesLista || []).forEach((o) => observacoes.push([e(ASSUNTO_OBS[o.assunto] || 'Outro'), e(r.local), e(o.descricao)])));

  // Condições climáticas: um par manhã/tarde por local
  const clima = [];
  lista.forEach((r) => [['Manhã', r.manha], ['Tarde', r.tarde]].forEach(([per, t]) => clima.push([
    e(per + (lista.length > 1 ? ' · ' + r.local : '')),
    e((OPER[t.operacao] || '—') + (t.operacao === 'sem_operacao' && t.motivo ? ' (' + t.motivo + ')' : '')),
    e((CLIMA[t.clima] || '—') + (t.clima === 'chuva' && t.ini ? ' ' + t.ini + (t.fim ? '–' + t.fim : '') : '')),
    e(fmt(num(t.mm) || 0)),
  ])));

  const resumo = (titulo, p) => secao(titulo)
    + '<table class="grade chave"><tr><td>DIAS COM REGISTRO</td><td class="c">' + p.dias + '</td></tr>'
    + '<tr><td>EFETIVO MÉDIO/DIA</td><td class="c">' + p.media + '</td></tr></table>'
    + tabela(['Serviço', 'Total acumulado'], p.servicos.map((s) => [e(s.nome), '<b>' + e(fmt(s.total) + (s.un ? ' ' + s.un : '')) + '</b>']), ['', 'd'], 'Nenhum serviço lançado no período');
  const mesNome = MESES[Number(dataIso.slice(5, 7)) - 1] + ' de ' + dataIso.slice(0, 4);
  const locais = uniq(lista.map((r) => r.local)).join(', ');
  const apontadores = uniq(lista.map((r) => r.criador));
  const emitido = Utilities.formatDate(new Date(), FUSO, 'dd/MM/yyyy HH:mm');
  const fotos = (c.fotos || []).map((f, i) => Object.assign({ n: i + 1 }, f));
  const checkin = c.checkin || [];
  const PRIOR = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };

  return '<html><head><meta charset="utf-8"><style>'
    + '@page{size:A4;margin:14mm 12mm;}'
    + 'body{font-family:Arial,Helvetica,sans-serif;font-size:9.5pt;color:#1F2D3D;margin:0;}'
    + '.topo{width:100%;border-collapse:collapse;border-bottom:2.5px solid #2E3E50;margin-bottom:12px;}.topo td{padding:0 0 8px;vertical-align:middle;}'
    + '.marca{width:42px;height:42px;background:#2E3E50;color:#fff;font-weight:bold;font-size:13pt;text-align:center;line-height:42px;}'
    + '.titulo{font-size:17pt;font-weight:bold;letter-spacing:.3px;padding-left:12px !important;}.titulo div{font-size:9pt;font-weight:normal;color:#5B6B7A;margin-top:2px;}'
    + '.num{text-align:right;font-size:20pt;font-weight:bold;color:#2E3E50;}.num div{font-size:7.5pt;letter-spacing:1px;color:#5B6B7A;}'
    + '.faixa{width:100%;border-collapse:collapse;background:#F5F7F9;border:1px solid #E3E7EB;margin-bottom:14px;}'
    + '.faixa td{padding:7px 10px;border-right:1px solid #E3E7EB;vertical-align:top;font-weight:bold;font-size:9pt;}'
    + '.faixa span{display:block;font-size:6.8pt;font-weight:normal;color:#7A8896;letter-spacing:.6px;margin-bottom:3px;}'
    + '.secao{background:#2E3E50;color:#fff;font-weight:bold;font-size:8.5pt;letter-spacing:.8px;padding:7px 10px;margin:14px 0 8px;text-transform:uppercase;page-break-after:avoid;}'
    + '.grade{width:100%;border-collapse:collapse;margin-bottom:6px;}.grade tr{page-break-inside:avoid;}'
    + '.grade th{background:#F5F7F9;color:#4A5866;text-align:left;font-size:7.8pt;letter-spacing:.5px;text-transform:uppercase;}'
    + '.grade th,.grade td{border:1px solid #E3E7EB;padding:6px 8px;vertical-align:middle;}'
    + '.grade.chave td:first-child{font-weight:bold;color:#4A5866;width:50%;}'
    + '.indices{width:100%;border-collapse:separate;border-spacing:8px;margin-bottom:10px;}'
    + '.indices td{width:50%;padding:0;}'
    + '.idx{background:#24374B;border-radius:8px;padding:7px 12px;}'
    + '.idx span{display:block;color:#C9D4DC;font-size:7.5pt;font-weight:normal;letter-spacing:.5px;text-transform:uppercase;margin-bottom:2px;}'
    + '.idx b{color:#fff;font-size:9.5pt;font-weight:bold;}'
    + '.c{text-align:center;}.d{text-align:right;}.vazio{text-align:center;color:#7A8896;}'
    + '.obs{font-size:8pt;color:#5B6B7A;margin-top:2px;}'
    + '.chip{display:inline-block;padding:2px 7px;border-radius:9px;font-size:6.8pt;font-weight:bold;letter-spacing:.3px;}'
    + '.chip.verde{background:#E1F3EA;color:#1E6B52;}.chip.vermelho{background:#F8E5E3;color:#B3261E;}'
    + '.chip.amarelo{background:#FFF4D6;color:#7A5200;}.chip.cinza{background:#EEF1F4;color:#4A5866;}.atraso{color:#B3261E;font-weight:bold;}'
    + '.fotos{width:100%;border-collapse:separate;border-spacing:8px;}.fotos td{width:50%;vertical-align:top;page-break-inside:avoid;}'
    + '.fotos img{width:100%;max-height:330px;object-fit:cover;border:1px solid #E3E7EB;}.legenda{font-size:8pt;color:#4A5866;margin-top:3px;}'
    + '.caixa{background:#F5F7F9;border:1px solid #E3E7EB;padding:9px 11px;white-space:pre-wrap;}'
    + '.quebra{page-break-before:always;}'
    + '.assin{width:100%;border-collapse:collapse;margin-top:46px;}.assin td{width:50%;text-align:center;padding:0 22px;vertical-align:top;}'
    + '.assin .linha{border-top:1px solid #555;padding-top:5px;font-weight:bold;}.assin .papel{font-size:8pt;color:#5B6B7A;}'
    + '.rodape{margin-top:22px;border-top:1px solid #E3E7EB;padding-top:6px;text-align:center;font-size:7.5pt;color:#9AA6B2;}'
    + '</style></head><body>'
    // Cabeçalho
    + '<table class="topo"><tr><td style="width:46px;"><div class="marca">GS</div></td>'
    + '<td class="titulo">RELATÓRIO DIÁRIO DE OBRA<div>' + e(c.obra || 'Gestão GranSul') + '</div></td>'
    + '<td class="num">' + e(c.numero) + '<div>RDO</div></td></tr></table>'
    + '<table class="faixa"><tr>'
    + '<td><span>CLIENTE</span>' + e(c.cliente || '—') + '</td>'
    + '<td><span>OBRA</span>' + e(c.obra || '—') + '</td>'
    + '<td><span>LOCAL / FRENTE</span>' + e(locais || '—') + '</td>'
    + '<td style="border-right:0;"><span>DATA</span>' + br(dataIso) + '</td></tr></table>'
    // Resumo geral
    + secao('Resumo geral')
    + '<table class="indices">'
    + '<tr>' + idx('EFETIVO', presentes.length) + idx('AUSENTES', ausentes.length) + '</tr>'
    + '<tr>' + idx('ATIVIDADES', atividades.length) + idx('ATIVIDADES PARALISADAS', paralisadas) + '</tr>'
    + '<tr>' + idx('EQUIPAMENTOS', nEquip) + idx('EQUIPAMENTOS PARADOS', parados) + '</tr>'
    + '<tr>' + idx('EVENTOS SSMA', eventos.length) + idx('PRECIPITAÇÃO (MM)', fmt(chuva)) + '</tr>'
    + '</table>'
    + secao('Condições climáticas')
    + tabela(['Período', 'Operação', 'Condição', 'mm'], clima, ['', '', '', 'd'])
    + secao('Lançamentos do dia')
    + tabela(['Local', 'Responsável pelo local', 'Apontador', 'Lançado em', 'Prazo'],
      lista.map((r) => [e(r.local), e(r.responsavel), e(r.criador), e(r.lancado_em || '—'), r.atrasado ? '<span class="chip vermelho">FORA DO PRAZO</span>' : '<span class="chip verde">NO PRAZO</span>']), [])
    // Atividades, efetivo, equipamentos
    + secao('Atividades do dia')
    + tabela(['#', 'Descrição', 'Local', 'Qtd', 'Status'], atividades, ['c', '', '', 'd', 'c'])
    + secao('Efetivo — total: ' + presentes.length)
    + tabela(['Função', 'Empresa', 'Qtd'], linhasEfetivo, ['', '', 'd'])
    + (ausentes.length ? '<div class="obs"><b>Ausentes:</b> ' + ausentes.map((n) => e(n + (pessoas[n].motivo ? ' (' + pessoas[n].motivo + ')' : ''))).join(', ') + '</div>' : '')
    + secao('Máquinas e equipamentos')
    + tabela(['Tipo', 'Descrição', 'Status', 'Horas', 'Qtd'], linhasEq, ['', '', '', 'd', 'd'])
    + (eventos.length ? secao('Eventos SSMA') + tabela(['Tipo', 'Local', 'Descrição', 'Providências'], eventos, []) : '')
    + secao('Observações do dia')
    + (observacoes.length ? tabela(['Assunto', 'Local', 'Descrição'], observacoes, []) : '')
    + (lista.some((r) => r.observacoes) ? '<div class="caixa">' + lista.filter((r) => r.observacoes).map((r) => (lista.length > 1 ? '<b>' + e(r.local) + ':</b> ' : '') + e(r.observacoes)).join('<br>') + '</div>' : '')
    + (!observacoes.length && !lista.some((r) => r.observacoes) ? '<div class="caixa">—</div>' : '')
    // Registro fotográfico (2 por linha)
    + (fotos.length ? '<div class="quebra"></div>' + secao('Registro fotográfico — ' + fotos.length)
      + '<table class="fotos">' + fotos.reduce((linhas, f, i) => { if (i % 2 === 0) linhas.push([]); linhas[linhas.length - 1].push(f); return linhas; }, [])
        .map((par) => '<tr>' + par.map((f) => '<td><img src="data:image/jpeg;base64,' + f.base64 + '"><div class="legenda">Foto ' + f.n
          + (lista.length > 1 ? ' · ' + e(f.local) : '') + '</div></td>').join('') + (par.length === 1 ? '<td></td>' : '') + '</tr>').join('') + '</table>' : '')
    // Resumos do período
    + '<div class="quebra"></div>'
    + resumo('Resumo da semana — ' + br(c.semana.ini) + ' a ' + br(c.semana.fim) + ' (até ' + br(dataIso) + ')', c.semana)
    + '<div class="quebra"></div>'
    + resumo('Resumo do mês — ' + mesNome + ' (até ' + br(dataIso) + ')', c.mes)
    + '<div class="quebra"></div>'
    + resumo('Resumo total da obra — ' + br(c.total.primeiro) + ' a ' + br(dataIso), c.total)
    // Check-in: itens em andamento
    + '<div class="quebra"></div>'
    + secao('Check-in — a fazer e fazendo: ' + checkin.length)
    + tabela(['Assunto', 'Responsável', 'Área', 'Prioridade', 'Prazo', 'Status'], checkin.map((x) => [
      (x.atencao ? '<b>★</b> ' : '') + '<b>' + e(x.assunto) + '</b>' + (x.descricao ? '<div class="obs">' + e(x.descricao) + '</div>' : ''),
      e(x.responsavel || '—'), e(x.area || '—'), e(PRIOR[x.prioridade] || x.prioridade || '—'),
      x.prazo ? (x.prazo < dataIso ? '<span class="atraso">' + br(x.prazo) + '</span>' : br(x.prazo)) : '—',
      x.status === 'fazendo' ? '<span class="chip amarelo">FAZENDO</span>' : '<span class="chip cinza">A FAZER</span>']), [], 'Nenhum item a fazer ou fazendo')
    // Assinaturas e rodapé
    + '<table class="assin"><tr>'
    + '<td><div class="linha">' + e(apontadores.join(' / ') || '—') + '</div><div class="papel">Apontador — Gestão GranSul</div></td>'
    + '<td><div class="linha">Fiscalização / Cliente</div><div class="papel">' + e(c.cliente || '') + '</div></td></tr></table>'
    + '<div class="rodape">RDO Nº ' + e(c.numero) + ' · ' + e(c.cliente || c.obra) + ' · Gerado pelo app Gestão GranSul em ' + emitido + ' por ' + e(c.quem) + '</div>'
    + '</body></html>';
}

/** PDF com a lista atual de check-in (todos os status), para impressão fora de um RDO específico. */
function relatorioCheckinPdf() {
  const u = exigirUsuario_(PERFIS_RDO.concat(['lider']));
  const ORDEM = { a_fazer: 0, fazendo: 1, concluido: 2, cancelado: 3 };
  const itens = lerAba_('checkin_itens').map((c) => ({
    assunto: String(c.assunto || ''), area: String(c.area || ''), responsavel: String(c.responsavel || ''),
    descricao: String(c.descricao || ''), prioridade: String(c.prioridade || ''), status: String(c.status || 'a_fazer'),
    prazo: isoData_(c.prazo_atual), atencao: ativo_(c.atencao_especial),
  })).sort((a, b) => (ORDEM[a.status] - ORDEM[b.status]) || String(a.prazo || '9').localeCompare(String(b.prazo || '9')));
  const html = montarHtmlCheckin_(itens, u.nome);
  const nome = 'Check-in ' + Utilities.formatDate(new Date(), FUSO, 'dd-MM-yyyy') + '.pdf';
  const blob = HtmlService.createHtmlOutput(html).getAs('application/pdf').setName(nome);
  const pasta = pastaRelatorios_();
  const antigos = pasta.getFilesByName(nome);
  while (antigos.hasNext()) antigos.next().setTrashed(true);
  const arquivo = pasta.createFile(blob);
  return { nome: nome, url: arquivo.getUrl(), base64: Utilities.base64Encode(blob.getBytes()), itens: itens.length };
}

/** PDF simples da lista de check-in (A4). */
function montarHtmlCheckin_(itens, quem) {
  const e = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));
  const br = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const hoje = isoData_(new Date());
  const STATUS = { a_fazer: ['A FAZER', 'cinza'], fazendo: ['FAZENDO', 'amarelo'], concluido: ['CONCLUÍDO', 'verde'], cancelado: ['CANCELADO', 'vermelho'] };
  const PRIOR = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
  const emitido = Utilities.formatDate(new Date(), FUSO, 'dd/MM/yyyy HH:mm');
  const linhas = itens.map((x) => {
    const st = STATUS[x.status] || [x.status.toUpperCase(), 'cinza'];
    const vencido = x.prazo && x.prazo < hoje && x.status !== 'concluido' && x.status !== 'cancelado';
    return '<tr><td>' + (x.atencao ? '<b>★</b> ' : '') + '<b>' + e(x.assunto) + '</b>'
      + (x.descricao ? '<div class="obs">' + e(x.descricao) + '</div>' : '') + '</td>'
      + '<td>' + e(x.area || '—') + '</td><td>' + e(x.responsavel || '—') + '</td>'
      + '<td class="c">' + e(PRIOR[x.prioridade] || x.prioridade || '—') + '</td>'
      + '<td class="c">' + (x.prazo ? (vencido ? '<span class="atraso">' + br(x.prazo) + '</span>' : br(x.prazo)) : '—') + '</td>'
      + '<td class="c"><span class="chip ' + st[1] + '">' + st[0] + '</span></td></tr>';
  }).join('');
  return '<html><head><meta charset="utf-8"><style>'
    + '@page{size:A4;margin:14mm 12mm;}'
    + 'body{font-family:Arial,Helvetica,sans-serif;font-size:9.5pt;color:#1F2D3D;margin:0;}'
    + '.topo{width:100%;border-collapse:collapse;border-bottom:2.5px solid #2E3E50;margin-bottom:12px;}.topo td{padding:0 0 8px;vertical-align:middle;}'
    + '.marca{width:42px;height:42px;background:#2E3E50;color:#fff;font-weight:bold;font-size:13pt;text-align:center;line-height:42px;}'
    + '.titulo{font-size:17pt;font-weight:bold;letter-spacing:.3px;padding-left:12px !important;}.titulo div{font-size:9pt;font-weight:normal;color:#5B6B7A;margin-top:2px;}'
    + '.grade{width:100%;border-collapse:collapse;margin-bottom:6px;}.grade tr{page-break-inside:avoid;}'
    + '.grade th{background:#F5F7F9;color:#4A5866;text-align:left;font-size:7.8pt;letter-spacing:.5px;text-transform:uppercase;}'
    + '.grade th,.grade td{border:1px solid #E3E7EB;padding:6px 8px;vertical-align:middle;}'
    + '.c{text-align:center;}.vazio{text-align:center;color:#7A8896;}'
    + '.obs{font-size:8pt;color:#5B6B7A;margin-top:2px;}'
    + '.chip{display:inline-block;padding:2px 7px;border-radius:9px;font-size:6.8pt;font-weight:bold;letter-spacing:.3px;}'
    + '.chip.verde{background:#E1F3EA;color:#1E6B52;}.chip.vermelho{background:#F8E5E3;color:#B3261E;}'
    + '.chip.amarelo{background:#FFF4D6;color:#7A5200;}.chip.cinza{background:#EEF1F4;color:#4A5866;}.atraso{color:#B3261E;font-weight:bold;}'
    + '.rodape{margin-top:22px;border-top:1px solid #E3E7EB;padding-top:6px;text-align:center;font-size:7.5pt;color:#9AA6B2;}'
    + '</style></head><body>'
    + '<table class="topo"><tr><td style="width:46px;"><div class="marca">GS</div></td>'
    + '<td class="titulo">CHECK-IN<div>Gestão GranSul</div></td></tr></table>'
    + '<table class="grade"><tr><th>Assunto</th><th>Área</th><th>Responsável</th><th class="c">Prioridade</th><th class="c">Prazo</th><th class="c">Situação</th></tr>'
    + (linhas || '<tr><td class="vazio" colspan="6">Nenhum item de check-in</td></tr>') + '</table>'
    + '<div class="rodape">Check-in · ' + itens.length + ' item' + (itens.length === 1 ? '' : 's') + ' · Gerado pelo app Gestão GranSul em ' + emitido + ' por ' + e(quem) + '</div>'
    + '</body></html>';
}

/* ---------------- Check-in ---------------- */

function listarCheckin() {
  exigirUsuario_(PERFIS_RDO.concat(['lider']));
  return lerAba_('checkin_itens').map((c) => ({
    id: c.id, criador: c.criador, responsavel: c.responsavel, area: c.area, assunto: c.assunto,
    descricao: c.descricao, prioridade: c.prioridade, status: c.status, prazo: isoData_(c.prazo_atual),
    atencao: ativo_(c.atencao_especial), criado_em: textoData_(c.criado_em), origem_pauta: !!c.pauta_origem_id,
    concluido_em: c.concluido_em ? isoData_(c.concluido_em) : '',
  }));
}

/** Só gerentes criam ou alteram itens do Check-in (regra combinada). */
function salvarCheckin(item) {
  const u = exigirUsuario_(PERFIS_GERENCIA);
  if (!item.assunto || !item.responsavel || !item.area) throw new Error('Preencha área, assunto e responsável.');
  if (['alta', 'media', 'baixa'].indexOf(item.prioridade) === -1) throw new Error('Prioridade inválida.');
  if (['a_fazer', 'fazendo', 'concluido', 'cancelado'].indexOf(item.status) === -1) throw new Error('Status inválido.');
  const agora = new Date().toISOString();
  if (item.id) {
    const atual = lerAba_('checkin_itens').find((x) => x.id === item.id);
    if (!atual) throw new Error('Item não encontrado.');
    if (String(atual.prazo_atual && isoData_(atual.prazo_atual)) !== String(item.prazo || '')) {
      const hist = JSON.parse(atual.historico_prazos || '[]');
      hist.push({ de: isoData_(atual.prazo_atual), para: item.prazo, por: u.email, em: agora });
      atualizarCelula_('checkin_itens', item.id, 'historico_prazos', JSON.stringify(hist));
    }
    const campos = {
      area: item.area, assunto: item.assunto, descricao: item.descricao || '', responsavel: item.responsavel,
      prioridade: item.prioridade, status: item.status, prazo_atual: item.prazo || '', atencao_especial: !!item.atencao,
    };
    Object.keys(campos).forEach((c) => atualizarCelula_('checkin_itens', item.id, c, campos[c]));
    atualizarCelula_('checkin_itens', item.id, 'atualizado_em', agora);
    if (item.status === 'concluido') atualizarCelula_('checkin_itens', item.id, 'concluido_em', agora);
    return { id: item.id };
  }
  const id = Utilities.getUuid();
  anexarLinhas_('checkin_itens', [{
    id: id, criador: u.nome, responsavel: item.responsavel, area: item.area, assunto: item.assunto, descricao: item.descricao || '',
    prioridade: item.prioridade, status: item.status || 'a_fazer', prazo_atual: item.prazo || '', historico_prazos: '[]',
    atencao_especial: !!item.atencao, concluido_em: '', criado_em: agora, atualizado_em: agora,
  }]);
  return { id: id };
}

/* ---------------- Pauta (líderes com senha própria) ---------------- */

const PAUTA_SESSAO_DIAS = 30;
const PAUTA_MAX_FALHAS = 5;
const PAUTA_BLOQUEIO_MIN = 15;
const PAUTA_SENHA_MIN = 6;
const PRIORIDADES = ['alta', 'media', 'baixa'];
const STATUS_ITENS = ['a_fazer', 'fazendo', 'concluido', 'cancelado'];

function hashSenha_(salt, texto) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + texto);
  return bytes.map((b) => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

/** Precisa criar senha: nunca criou ou não tem senha válida gravada (ex.: dados migrados). */
function precisaSenha_(l) {
  return !ativo_(l.primeiro_acesso_feito) || String(l.senha_hash || '').indexOf('$') === -1;
}

/** Nomes dos líderes para a tela de entrada. Não expõe senha. */
function listarLideresPauta() {
  return lerAba_('pauta_lideres').map((l) => ({
    id: l.id, nome: l.nome, setor: l.setor || '', funcao: l.funcao || '', primeiro: precisaSenha_(l),
  })).sort(comparaNome_);
}

/** Valida a senha do líder (ou cria no primeiro acesso) e devolve token de 30 dias. */
function entrarPauta(liderId, senha) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const l = lerAba_('pauta_lideres').find((x) => x.id === liderId);
    if (!l) throw new Error('Líder não encontrado.');
    const agora = new Date();
    const bloqueadoAte = l.bloqueado_ate ? new Date(l.bloqueado_ate) : null;
    if (bloqueadoAte && bloqueadoAte > agora) {
      throw new Error('Acesso bloqueado após senhas erradas. Tente às ' + Utilities.formatDate(bloqueadoAte, FUSO, 'HH:mm') + '.');
    }
    senha = String(senha || '');
    if (precisaSenha_(l)) {
      if (senha.length < PAUTA_SENHA_MIN) throw new Error('Crie uma senha com pelo menos ' + PAUTA_SENHA_MIN + ' caracteres.');
      const salt = Utilities.getUuid().slice(0, 8);
      atualizarCelula_('pauta_lideres', l.id, 'senha_hash', salt + '$' + hashSenha_(salt, senha));
      atualizarCelula_('pauta_lideres', l.id, 'primeiro_acesso_feito', true);
    } else {
      const partes = String(l.senha_hash || '').split('$');
      if (partes.length !== 2 || hashSenha_(partes[0], senha) !== partes[1]) {
        const falhas = (Number(l.tentativas_falhas) || 0) + 1;
        const bloqueia = falhas >= PAUTA_MAX_FALHAS;
        atualizarCelula_('pauta_lideres', l.id, 'tentativas_falhas', bloqueia ? 0 : falhas);
        if (bloqueia) atualizarCelula_('pauta_lideres', l.id, 'bloqueado_ate', new Date(agora.getTime() + PAUTA_BLOQUEIO_MIN * 60000).toISOString());
        throw new Error(bloqueia
          ? 'Senha incorreta. Acesso bloqueado por ' + PAUTA_BLOQUEIO_MIN + ' minutos.'
          : 'Senha incorreta. Tentativas restantes: ' + (PAUTA_MAX_FALHAS - falhas) + '.');
      }
    }
    atualizarCelula_('pauta_lideres', l.id, 'tentativas_falhas', 0);
    atualizarCelula_('pauta_lideres', l.id, 'bloqueado_ate', '');
    const token = Utilities.getUuid() + Utilities.getUuid();
    const expira = new Date(agora.getTime() + PAUTA_SESSAO_DIAS * 86400000);
    anexarLinhas_('pauta_sessoes', [{ token_hash: hashSenha_('token', token), lider_id: l.id, expira_em: expira.toISOString(), criado_em: agora.toISOString() }]);
    return { token: token, quem: l.nome, lider: { id: l.id, nome: l.nome, setor: l.setor || '' } };
  } finally {
    lock.releaseLock();
  }
}

/** Líder logado pelo token, se a sessão ainda valer. */
function sessaoPauta_(token) {
  if (!token) return null;
  const h = hashSenha_('token', String(token));
  const s = lerAba_('pauta_sessoes').find((x) => x.token_hash === h);
  if (!s || new Date(s.expira_em) <= new Date()) return null;
  const l = lerAba_('pauta_lideres').find((x) => x.id === s.lider_id);
  return l ? { id: l.id, nome: l.nome, setor: l.setor || '' } : null;
}

/** Quem está usando a Pauta: líder com token válido, ou usuário autorizado do sistema. */
function quemPauta_(token) {
  const lider = sessaoPauta_(token);
  if (lider) return { quem: lider.nome, lider: lider };
  const u = exigirUsuario_(PERFIS_RDO);
  return { quem: u.nome, lider: null };
}

function listarPauta(token) {
  const q = quemPauta_(token);
  const lideres = lerAba_('pauta_lideres');
  const nomePor = {};
  lideres.forEach((l) => { nomePor[l.id] = l.nome; });
  const itens = lerAba_('pauta_itens').map((x) => ({
    id: x.id, assunto: x.assunto, descricao: x.descricao || '', area: x.area, prioridade: x.prioridade,
    prazo: isoData_(x.prazo), status: x.status, criador_setor: x.criador_setor || '',
    responsavel_id: x.responsavel_id, responsavel: nomePor[x.responsavel_id] || '', responsavel_setor: x.responsavel_setor || '',
  })).sort((a, b) => (a.prazo || '9999').localeCompare(b.prazo || '9999'));
  return {
    quem: q.quem,
    itens: itens,
    lideres: lideres.map((l) => ({ id: l.id, nome: l.nome, setor: l.setor || '' })).sort(comparaNome_),
  };
}

/** Cria ou altera item da Pauta. Todo item salvo entra (ou é atualizado) no Check-in. */
function salvarPautaItem(token, item) {
  const q = quemPauta_(token);
  if (!item.assunto || !item.area || !item.responsavel_id) throw new Error('Preencha área, assunto e responsável.');
  if (!item.prazo) throw new Error('Informe o prazo.');
  if (PRIORIDADES.indexOf(item.prioridade) === -1) throw new Error('Prioridade inválida.');
  const status = item.status || 'a_fazer';
  if (STATUS_ITENS.indexOf(status) === -1) throw new Error('Status inválido.');
  const resp = lerAba_('pauta_lideres').find((l) => l.id === item.responsavel_id);
  if (!resp) throw new Error('Responsável inválido.');
  const agora = new Date().toISOString();
  const campos = {
    area: item.area, assunto: item.assunto, descricao: item.descricao || '', prioridade: item.prioridade,
    prazo: item.prazo, status: status, responsavel_id: resp.id, responsavel_setor: resp.setor || '', atualizado_em: agora,
  };
  let id = item.id;
  if (id) {
    if (!lerAba_('pauta_itens').find((x) => x.id === id)) throw new Error('Item não encontrado.');
    Object.keys(campos).forEach((c) => atualizarCelula_('pauta_itens', id, c, campos[c]));
  } else {
    id = Utilities.getUuid();
    anexarLinhas_('pauta_itens', [Object.assign({
      id: id, criador_id: q.lider ? q.lider.id : '', criador_setor: q.lider ? q.lider.setor : '',
      registrado_por: q.quem, criado_em: agora, transferido_em: '',
    }, campos)]);
  }
  espelharNoCheckin_(id, q.quem, resp.nome, campos);
  return { id: id };
}

/** Pauta → Check-in: cria o item do Check-in ligado ao item da Pauta, ou atualiza o existente. */
function espelharNoCheckin_(pautaId, criadorNome, responsavelNome, campos) {
  const agora = new Date().toISOString();
  const dados = {
    area: campos.area, assunto: campos.assunto, descricao: campos.descricao, responsavel: responsavelNome,
    prioridade: campos.prioridade, status: campos.status, prazo_atual: campos.prazo, atualizado_em: agora,
  };
  const existente = lerAba_('checkin_itens').find((x) => x.pauta_origem_id === pautaId);
  if (existente) {
    Object.keys(dados).forEach((c) => atualizarCelula_('checkin_itens', existente.id, c, dados[c]));
  } else {
    anexarLinhas_('checkin_itens', [Object.assign({
      id: Utilities.getUuid(), pauta_origem_id: pautaId, criador: criadorNome, historico_prazos: '[]',
      atencao_especial: false, concluido_em: '', criado_em: agora,
    }, dados)]);
  }
  atualizarCelula_('pauta_itens', pautaId, 'transferido_em', agora);
}

/** Gerente cadastra um líder. No primeiro acesso, o próprio líder cria a senha. */
function cadastrarLider(nome, setor, funcao) {
  exigirUsuario_(PERFIS_GERENCIA);
  nome = String(nome || '').trim();
  if (!nome) throw new Error('Informe o nome do líder.');
  const id = Utilities.getUuid();
  anexarLinhas_('pauta_lideres', [{
    id: id, nome: nome, papel: 'lider', senha_hash: '', primeiro_acesso_feito: false, criado_em: new Date().toISOString(),
    tentativas_falhas: 0, bloqueado_ate: '', setor: setor || '', funcao: funcao || '',
  }]);
  return { id: id };
}

/** Gerente zera a senha do líder e encerra as sessões dele. */
function resetarSenhaLider(liderId) {
  exigirUsuario_(PERFIS_GERENCIA);
  const agora = new Date().toISOString();
  atualizarCelula_('pauta_lideres', liderId, 'senha_hash', '');
  atualizarCelula_('pauta_lideres', liderId, 'primeiro_acesso_feito', false);
  atualizarCelula_('pauta_lideres', liderId, 'tentativas_falhas', 0);
  atualizarCelula_('pauta_lideres', liderId, 'bloqueado_ate', '');
  lerAba_('pauta_sessoes').filter((s) => s.lider_id === liderId).forEach((s) => atualizarCelula_('pauta_sessoes', s.token_hash, 'expira_em', agora));
}

/* ---------------- Cadastros ---------------- */

/**
 * obrig: campos obrigatórios · unico: campo sem repetição (entre ativos)
 * baixa: coluna de baixa lógica (lixeira = baixa, histórico fica) · usos: onde o registro é referenciado
 * (sem coluna de baixa, a lixeira só exclui se não houver uso).
 */
const CADASTROS = {
  locais: { obrig: ['nome'], unico: 'nome', baixa: '', usos: [['rdo', 'local_id'], ['rdo_atividades', 'local_id'], ['equipamento_confirmacoes', 'local_id']] },
  colaboradores: { obrig: ['nome'], unico: '', baixa: 'inativo_em', usos: [] },
  funcoes_efetivo: { obrig: ['nome'], unico: 'nome', baixa: '', usos: [['colaboradores', 'funcao', 'nome']], renomeia: ['colaboradores', 'funcao'] },
  categorias_efetivo: { obrig: ['nome', 'empresa'], unico: 'nome', baixa: '', usos: [['colaboradores', 'categoria', 'nome']], renomeia: ['colaboradores', 'categoria'] },
  equipamentos: { obrig: ['codigo', 'descricao', 'tipo'], unico: 'codigo', baixa: 'baixa_em', usos: [] },
  empresas: { obrig: ['nome'], unico: 'nome', baixa: '',
    usos: [['categorias_efetivo', 'empresa', 'nome'], ['colaboradores', 'grupo_terceiro', 'nome'], ['equipamentos', 'empresa', 'nome']],
    renomeia: [['categorias_efetivo', 'empresa'], ['colaboradores', 'grupo_terceiro'], ['equipamentos', 'empresa']] },
  especificacoes_veiculos: { obrig: ['tipo', 'nome'], unico: '', unicoCombo: ['tipo', 'nome'], baixa: '', usos: [['equipamentos', 'especificacao', 'nome']], renomeia: ['equipamentos', 'especificacao'] },
  catalogo_veiculos: { obrig: ['tipo', 'marca', 'modelo'], unico: '', unicoCombo: ['tipo', 'marca', 'modelo'], baixa: '', usos: [] },
  atividades_padrao: { obrig: ['nome'], unico: 'nome', baixa: '', usos: [['rdo_atividades', 'atividade', 'nome']] },
  unidades_medida: { obrig: ['sigla'], unico: 'sigla', baixa: '', usos: [['rdo_atividades', 'unidade_id'], ['atividades_padrao', 'unidade_id']] },
  motivos_justificativa: { obrig: ['tipo', 'descricao'], unico: '', baixa: '', usos: [['rdo', 'motivo_manha_id'], ['rdo', 'motivo_tarde_id'], ['rdo_equipamentos', 'justificativa_id'], ['rdo_atividades', 'justificativa_id']] },
};
const CAMPOS_NUMERICOS = ['ano_fabricacao', 'medicao_entrada', 'locacao_mensal', 'baixada_dias', 'num_colaboradores'];
const ROTULOS = {
  nome: 'nome', codigo: 'código', descricao: 'descrição', tipo: 'tipo', sigla: 'sigla', funcao: 'função',
  baixada_dias: 'baixada (dias)', ano_fabricacao: 'ano', medicao_entrada: 'medição na entrada', locacao_mensal: 'locação mensal',
  origem: 'origem', categoria: 'setor', empresa: 'empresa',
};
const rotulo_ = (c, tabela) => (tabela === 'equipamentos' && c === 'descricao' ? 'marca' : ROTULOS[c] || c.replace(/_/g, ' '));

/** Todos os cadastros de uma vez, sem objetos Date (datas viram AAAA-MM-DD). */
function carregarCadastros() {
  const u = exigirUsuario_(PERFIS_RDO);
  garantirAba_('empresas');
  garantirCatalogo_();
  garantirEspecificacoes_();
  const r = {};
  Object.keys(CADASTROS).forEach((t) => { r[t] = lerAba_(t).map(semDatas_); });
  const nomes = (aba) => lerAba_(aba).map((x) => String(x.nome || '')).filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const hojeVencimento = isoData_(new Date());
  r.colaboradores = r.colaboradores.map((c) => {
    const cnh = situacaoVencimento_(isoData_(c.cnh_validade), hojeVencimento);
    const dd = situacaoVencimento_(isoData_(c.direcao_defensiva_validade), hojeVencimento);
    return Object.assign(c, {
      _classe: classeFuncao_(c.funcao), _apto: motoristaApto_(c),
      _cnhSituacao: cnh.situacao, _cnhDias: cnh.dias,
      _ddSituacao: dd.situacao, _ddDias: dd.dias,
    });
  });
  r.categorias = nomes('categorias_efetivo');
  r.funcoes = nomes('funcoes_efetivo');
  r.listas = VALORES_PERMITIDOS;
  r.podeEditar = PERFIS_GERENCIA.indexOf(u.perfil) !== -1;
  return r;
}

/** Cria (sem id) ou altera (com id) um registro de cadastro. Só gerente. */
function salvarCadastro(tabela, reg) {
  exigirUsuario_(PERFIS_GERENCIA);
  const cfg = CADASTROS[tabela];
  if (!cfg) throw new Error('Cadastro inválido.');
  const colunas = cabecalho_(tabela);
  const dados = {};
  Object.keys(reg || {}).forEach((c) => {
    if (c === 'id' || c === 'criado_em' || c === cfg.baixa || colunas.indexOf(c) === -1) return;
    let v = reg[c];
    if (typeof v === 'string') v = v.trim();
    if (CAMPOS_NUMERICOS.indexOf(c) !== -1 && v !== '' && v !== null && v !== undefined) {
      v = Number(String(v).replace(',', '.'));
      if (isNaN(v)) throw new Error('Valor numérico inválido em ' + rotulo_(c, tabela) + '.');
    }
    if (v !== '' && !valorPermitido(tabela + '.' + c, v)) throw new Error('Valor não permitido em ' + rotulo_(c, tabela) + ': ' + v + '.');
    dados[c] = v === null || v === undefined ? '' : v;
  });
  // Empresa: nº de colaboradores inteiro e previsão de saída não anterior à entrada
  if (tabela === 'empresas') {
    if (dados.num_colaboradores !== '' && dados.num_colaboradores !== undefined && (dados.num_colaboradores < 0 || dados.num_colaboradores % 1 !== 0)) {
      throw new Error('Nº de colaboradores deve ser um número inteiro, zero ou maior.');
    }
    if (dados.data_entrada && dados.previsao_saida && String(dados.previsao_saida) < String(dados.data_entrada)) {
      throw new Error('A previsão de saída não pode ser anterior à data de entrada.');
    }
  }
  // Ano do equipamento/veículo: de 2015 a 2050
  if (tabela === 'equipamentos' && dados.ano_fabricacao !== '' && dados.ano_fabricacao !== undefined
    && (dados.ano_fabricacao < 2015 || dados.ano_fabricacao > 2050 || dados.ano_fabricacao % 1 !== 0)) {
    throw new Error('Ano deve estar entre 2015 e 2050.');
  }
  // Direção defensiva editada na linha do veículo: vale para a conferência abaixo e é gravada no Efetivo
  const novaDD = tabela === 'equipamentos' && dados.operador_id && dados.tipo !== 'Equipamento' && reg && reg._dd ? isoData_(reg._dd) : '';
  if (novaDD && !/^\d{4}-\d{2}-\d{2}$/.test(novaDD)) throw new Error('Data de direção defensiva inválida.');
  let condutor = null;
  // Motorista/operador fixo: do efetivo ativo; Leve e Pesado só motorista apto; Equipamento só operador
  if (tabela === 'equipamentos' && dados.operador_id) {
    condutor = lerAba_('colaboradores').find((x) => x.id === dados.operador_id && !x.inativo_em);
    const conferir = condutor && novaDD ? Object.assign({}, condutor, { direcao_defensiva_validade: novaDD }) : condutor;
    const erroCondutor = condutorInvalido_(conferir, classeExigida_(dados.tipo));
    if (erroCondutor) throw new Error(erroCondutor);
  }
  const gravarDD = () => {
    if (condutor && novaDD && isoData_(condutor.direcao_defensiva_validade) !== novaDD) {
      atualizarLinha_('colaboradores', condutor.id, { direcao_defensiva_validade: novaDD });
    }
  };
  // Equipamento de terceiro: locação não é controlada por nós
  if (tabela === 'equipamentos' && dados.origem === 'Terceiro') dados.locacao_mensal = '';
  // Efetivo sem empresa informada: usa a empresa cadastrada no setor
  if (tabela === 'colaboradores' && !dados.grupo_terceiro && dados.categoria) {
    dados.grupo_terceiro = String((lerAba_('categorias_efetivo').find((x) => x.nome === dados.categoria) || {}).empresa || '');
  }
  cfg.obrig.forEach((c) => {
    if (dados[c] === '' || dados[c] === undefined) throw new Error('Preencha o campo obrigatório: ' + rotulo_(c, tabela) + '.');
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const linhas = lerAba_(tabela);
    if (cfg.unicoCombo) {
      const chave = (o) => cfg.unicoCombo.map((c) => String(o[c] || '').toLowerCase()).join('|');
      if (linhas.some((x) => x.id !== reg.id && chave(x) === chave(dados))) throw new Error('Este item já está cadastrado.');
    }
    if (cfg.unico) {
      const chave = String(dados[cfg.unico]).toLowerCase();
      const dup = linhas.find((x) => x.id !== reg.id && String(x[cfg.unico] || '').toLowerCase() === chave && !(cfg.baixa && x[cfg.baixa]));
      if (dup) throw new Error('Já existe um registro com ' + rotulo_(cfg.unico, tabela) + ' "' + dados[cfg.unico] + '".');
    }
    if (reg.id) {
      const atual = linhas.find((x) => x.id === reg.id);
      if (!atual) throw new Error('Registro não encontrado.');
      atualizarLinha_(tabela, reg.id, dados);
      gravarDD();
      // Renomear função ou setor atualiza os colaboradores que usam o nome antigo
      if (cfg.renomeia && dados.nome && String(atual.nome) !== String(dados.nome)) {
        const pares = Array.isArray(cfg.renomeia[0]) ? cfg.renomeia : [cfg.renomeia];
        pares.forEach((p) => renomearReferencias_(p[0], p[1], atual.nome, dados.nome));
      }
      return { id: reg.id };
    }
    const id = Utilities.getUuid();
    if (tabela === 'locais' && !dados.projeto_id) dados.projeto_id = (lerAba_('projetos')[0] || {}).id || '';
    anexarLinhas_(tabela, [Object.assign({ id: id, criado_em: new Date().toISOString() }, dados)]);
    gravarDD();
    return { id: id };
  } finally {
    lock.releaseLock();
  }
}

/** Lixeira: baixa lógica quando a tabela tem coluna de baixa; senão exclui, se não estiver em uso. */
function excluirCadastro(tabela, id) {
  exigirUsuario_(PERFIS_GERENCIA);
  const cfg = CADASTROS[tabela];
  if (!cfg) throw new Error('Cadastro inválido.');
  const reg = lerAba_(tabela).find((x) => x.id === id);
  if (!reg) throw new Error('Registro não encontrado.');
  if (cfg.baixa) {
    const dados = {};
    dados[cfg.baixa] = isoData_(new Date());
    atualizarLinha_(tabela, id, dados);
    return { baixa: true };
  }
  cfg.usos.forEach((u) => {
    const valor = String(reg[u[2] || 'id']);
    if (lerAba_(u[0]).some((x) => String(x[u[1]]) === valor)) {
      throw new Error('Não é possível excluir: está em uso em ' + ({ rdo: 'RDO', rdo_atividades: 'atividades do RDO', rdo_equipamentos: 'equipamentos do RDO', atividades_padrao: 'atividades padrão', equipamento_confirmacoes: 'confirmação de equipamentos', colaboradores: 'efetivo', categorias_efetivo: 'setores', equipamentos: 'equipamentos e veículos' }[u[0]] || u[0]) + '.');
    }
  });
  excluirLinha_(tabela, id); // marca excluido_em; a linha fica na planilha
  return { excluido: true };
}

/** Lixeira do RDO: tira o RDO e tudo que depende dele das telas. Fica na planilha, marcado como excluído. */
function excluirRdo(id) {
  exigirUsuario_(PERFIS_GERENCIA);
  const reg = lerAba_('rdo').find((x) => x.id === id);
  if (!reg) throw new Error('RDO não encontrado.');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    apagarRdos_(new Set([String(id)]), 'excluido');
    return { excluido: true };
  } finally {
    lock.releaseLock();
  }
}

/** Troca um texto antigo pelo novo numa coluna inteira (uma gravação só). */
function renomearReferencias_(nome, coluna, antigo, novo) {
  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  const ultima = ultimaLinha_(aba);
  if (ultima < 2) return;
  const ci = aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0].map(String).indexOf(coluna);
  if (ci < 0) return;
  const faixa = aba.getRange(2, ci + 1, ultima - 1, 1);
  const vals = faixa.getValues();
  let mudou = false;
  vals.forEach((r) => { if (String(r[0]) === String(antigo)) { r[0] = novo; mudou = true; } });
  if (mudou) { faixa.setValues(vals); esquecerAbas_(); }
}

/** Classe pela função: "operador" ou "motorista" (vazio para as demais). */
function classeFuncao_(funcao) {
  const f = String(funcao || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (f.indexOf('operador') === 0) return 'operador';
  if (f.indexOf('motorista') === 0) return 'motorista';
  return '';
}

/** Leve: motorista (qualquer função). Pesado: motorista com função de motorista. Equipamento: operador. */
function classeExigida_(tipoEquipamento) {
  if (tipoEquipamento === 'Equipamento') return 'operador';
  return tipoEquipamento === 'Pesado' ? 'motorista_pesado' : 'motorista';
}

/** Cabeçalho real da aba (permite colunas novas sem alterar o Codigo.gs). */
function cabecalho_(nome) {
  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  return aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0].map(String).filter(Boolean);
}

/** Cria a aba catalogo_veiculos e preenche cada tipo da lista base (CATALOGO_PADRAO) que ainda não tem itens. */
function garantirCatalogo_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let aba = ss.getSheetByName('catalogo_veiculos');
  if (!aba) {
    aba = ss.insertSheet('catalogo_veiculos');
    aba.getRange(1, 1, 1, TABELAS.catalogo_veiculos.length).setValues([TABELAS.catalogo_veiculos]);
    aba.setFrozenRows(1);
  }
  const existentes = lerAba_('catalogo_veiculos');
  const agora = new Date().toISOString();
  const linhas = [];
  Object.keys(CATALOGO_PADRAO).forEach((tipo) => {
    if (existentes.some((x) => x.tipo === tipo)) return;
    const lista = CATALOGO_PADRAO[tipo];
    Object.keys(lista).forEach((marca) => {
      lista[marca].forEach((modelo) => linhas.push([Utilities.getUuid(), tipo, marca, modelo, agora]));
    });
  });
  if (linhas.length) { aba.getRange(ultimaLinha_(aba) + 1, 1, linhas.length, 5).setValues(linhas); esquecerAbas_(); }
}

/** Cria a aba especificacoes_veiculos e preenche cada tipo de ESPECIFICACOES_PADRAO que ainda não tem itens. */
function garantirEspecificacoes_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let aba = ss.getSheetByName('especificacoes_veiculos');
  if (!aba) {
    aba = ss.insertSheet('especificacoes_veiculos');
    aba.getRange(1, 1, 1, TABELAS.especificacoes_veiculos.length).setValues([TABELAS.especificacoes_veiculos]);
    aba.setFrozenRows(1);
  }
  const existentes = lerAba_('especificacoes_veiculos');
  const agora = new Date().toISOString();
  const linhas = [];
  Object.keys(ESPECIFICACOES_PADRAO).forEach((tipo) => {
    if (existentes.some((x) => x.tipo === tipo)) return;
    ESPECIFICACOES_PADRAO[tipo].forEach((nome) => linhas.push([Utilities.getUuid(), tipo, nome, agora]));
  });
  if (linhas.length) { aba.getRange(ultimaLinha_(aba) + 1, 1, linhas.length, 4).setValues(linhas); esquecerAbas_(); }
}

/** Cria a aba com o cabeçalho de TABELAS, se ainda não existir. */
function garantirAba_(nome) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName(nome)) return;
  const aba = ss.insertSheet(nome);
  aba.getRange(1, 1, 1, TABELAS[nome].length).setValues([TABELAS[nome]]);
  aba.setFrozenRows(1);
  esquecerAbas_();
}

/** Apaga RDOs e todas as linhas ligadas a eles. */
function apagarRdos_(ids, substitutoOuMotivo) {
  marcarOnde_('rdo', 'id', ids, 'substituido_por', substitutoOuMotivo || 'excluido');
  ['rdo', 'rdo_efetivo', 'rdo_equipamentos', 'rdo_atividades', 'rdo_eventos', 'rdo_observacoes', 'rdo_fotos', 'rdo_paralisacoes']
    .forEach((aba) => excluirLinhasOnde_(aba, aba === 'rdo' ? 'id' : 'rdo_id', ids));
}

/**
 * NADA é apagado da planilha (ela é a base de consulta do robô). "Excluir" = preencher a coluna
 * excluido_em (criada na hora, se a aba ainda não tiver). lerAba_ não devolve linhas marcadas.
 */
const COLUNA_EXCLUIDO = 'excluido_em';

/** Índice (0-based) da coluna; cria no fim do cabeçalho se não existir. */
function colunaGarantida_(aba, nome) {
  const n = Math.max(aba.getLastColumn(), 1);
  const cab = aba.getRange(1, 1, 1, n).getValues()[0].map(String);
  let ci = cab.indexOf(nome);
  if (ci >= 0) return ci;
  ci = cab.length;
  while (ci > 0 && cab[ci - 1] === '') ci--;
  aba.getRange(1, ci + 1).setValue(nome);
  return ci;
}

/** Preenche coluna = valor nas linhas cuja coluna de busca está em ids, sem sobrescrever o que já tem valor. */
function marcarOnde_(nome, colunaBusca, ids, coluna, valor) {
  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  if (!aba) return 0;
  const ultima = ultimaLinha_(aba);
  if (ultima < 2) return 0;
  const cb = aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0].map(String).indexOf(colunaBusca);
  if (cb < 0) return 0;
  const cm = colunaGarantida_(aba, coluna);
  const chaves = aba.getRange(2, cb + 1, ultima - 1, 1).getValues();
  const faixa = aba.getRange(2, cm + 1, ultima - 1, 1);
  const vals = faixa.getValues();
  let n = 0;
  chaves.forEach((r, i) => {
    if (ids.has(String(r[0])) && (vals[i][0] === '' || vals[i][0] === null)) { vals[i][0] = valor; n++; }
  });
  if (n) faixa.setValues(vals);
  esquecerAbas_();
  return n;
}

/** "Exclui" (marca excluido_em) as linhas cuja coluna está em ids. Nenhuma linha sai da planilha. */
function excluirLinhasOnde_(nome, coluna, ids) {
  return marcarOnde_(nome, coluna, ids, COLUNA_EXCLUIDO, new Date().toISOString());
}

function semDatas_(o) {
  const s = {};
  Object.keys(o).forEach((k) => { s[k] = o[k] instanceof Date ? isoData_(o[k]) : o[k]; });
  return s;
}

/* ---------------- Ferramentas da planilha ---------------- */

/** Cria a aba de usuários (rode uma vez). Depois, preencha com os e-mails autorizados. */
function criarAbaUsuarios() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let aba = ss.getSheetByName('usuarios');
  if (!aba) aba = ss.insertSheet('usuarios');
  if (aba.getRange(1, 1).getValue() === '') {
    aba.getRange(1, 1, 1, 5).setValues([['email', 'nome', 'perfil', 'ativo', 'criado_em']]);
    aba.setFrozenRows(1);
  }
}

/* ---------------- Utilitários ---------------- */

/**
 * Abas já lidas nesta chamada ao servidor (cada google.script.run é uma execução nova, então
 * nada fica velho entre chamadas). Qualquer gravação esquece tudo; lerAba_ devolve cópias,
 * para uma função não alterar o que outra vai ler.
 */
let ABAS_LIDAS_ = {};
function esquecerAbas_() { ABAS_LIDAS_ = {}; }

function lerAba_(nome) {
  if (!ABAS_LIDAS_[nome]) {
    const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
    if (!aba) throw new Error('Aba não encontrada: ' + nome);
    const v = aba.getDataRange().getValues();
    const cab = v.length ? v[0].map(String) : [];
    // A primeira coluna é sempre a chave do registro; célula só com FALSE (caixa de seleção) não conta como linha.
    const cx = cab.indexOf(COLUNA_EXCLUIDO);
    ABAS_LIDAS_[nome] = v.length < 2 ? [] : v.slice(1).filter((r) => r[0] !== '' && r[0] !== null && (cx < 0 || r[cx] === '' || r[cx] === null)).map((r) => {
      const o = {};
      cab.forEach((c, i) => { o[c] = r[i]; });
      return o;
    });
  }
  return ABAS_LIDAS_[nome].map((o) => Object.assign({}, o));
}

/** Número da linha (2 em diante) do registro com esta chave na coluna A; -1 se não existe. Lê só a coluna A. */
function linhaDoId_(aba, id) {
  const ultima = ultimaLinha_(aba);
  if (ultima < 2) return -1;
  const ids = aba.getRange(2, 1, ultima - 1, 1).getValues();
  const i = ids.findIndex((r) => String(r[0]) === String(id));
  return i < 0 ? -1 : i + 2;
}

function anexarLinhas_(nome, objetos) {
  if (!objetos.length) return;
  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  const cab = aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0].map(String);
  const linhas = objetos.map((o) => cab.map((c) => (o[c] === undefined || o[c] === null ? '' : o[c])));
  aba.getRange(ultimaLinha_(aba) + 1, 1, linhas.length, cab.length).setValues(linhas);
  esquecerAbas_();
}

/** Última linha com chave na coluna A (getLastRow conta caixas de seleção e valores soltos). */
function ultimaLinha_(aba) {
  const v = aba.getRange(1, 1, aba.getMaxRows(), 1).getValues();
  let i = v.length - 1;
  while (i > 0 && (v[i][0] === '' || v[i][0] === null)) i--;
  return i + 1;
}

function atualizarCelula_(nome, id, coluna, valor) {
  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  const ci = aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0].map(String).indexOf(coluna);
  const ri = ci >= 0 ? linhaDoId_(aba, id) : -1;
  if (ri > 1) aba.getRange(ri, ci + 1).setValue(valor);
  esquecerAbas_();
}

/** Atualiza vários campos de uma linha numa única gravação. */
function atualizarLinha_(nome, id, dados) {
  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  const n = aba.getLastColumn();
  const cab = aba.getRange(1, 1, 1, n).getValues()[0].map(String);
  const ri = linhaDoId_(aba, id);
  if (ri < 2) throw new Error('Registro não encontrado.');
  const faixa = aba.getRange(ri, 1, 1, n);
  const linha = faixa.getValues()[0];
  Object.keys(dados).forEach((c) => { const ci = cab.indexOf(c); if (ci >= 0) linha[ci] = dados[c]; });
  faixa.setValues([linha]);
  esquecerAbas_();
}

/** "Exclui" um registro: marca excluido_em (a linha nunca sai da planilha). */
function excluirLinha_(nome, id) {
  excluirLinhasOnde_(nome, 'id', new Set([String(id)]));
}

function ativo_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}

function isoData_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, FUSO, 'yyyy-MM-dd');
  const t = String(v || '').trim();
  const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return br[3] + '-' + br[2] + '-' + br[1];
  return t.slice(0, 10);
}

/** Mensagem de erro se a pessoa não pode conduzir (motorista: CNH e direção defensiva em dia; operador: função "Operador …"). */
function condutorInvalido_(p, precisa) {
  if (!p) return 'escolha um ' + (precisa === 'operador' ? 'operador' : 'motorista') + ' ativo do Efetivo.';
  if (precisa === 'motorista_pesado' && classeFuncao_(p.funcao) !== 'motorista') return p.nome + ' não tem função de motorista (exigida para veículo pesado).';
  if (precisa !== 'operador' && !motoristaApto_(p)) return p.nome + ' está sem CNH ou direção defensiva em dia.';
  if (precisa === 'operador' && classeFuncao_(p.funcao) !== 'operador') return p.nome + ' não tem função de operador.';
  return '';
}

/** Pode dirigir: qualquer função, com CNH (número e validade em dia) e direção defensiva em dia. */
function motoristaApto_(c) {
  const hoje = isoData_(new Date());
  const cnh = isoData_(c.cnh_validade);
  const dd = isoData_(c.direcao_defensiva_validade);
  return !!String(c.cnh_numero || '').trim() && !!cnh && cnh >= hoje && !!dd && dd >= hoje;
}

/** Situação de vencimento de uma data (mesma régua de motoristaApto_: vencido se < hoje). Sem data, sem alerta. */
function situacaoVencimento_(dataIso, hoje) {
  if (!dataIso) return { situacao: '', dias: null };
  const dias = Math.round((new Date(dataIso + 'T00:00:00') - new Date(hoje + 'T00:00:00')) / 86400000);
  if (dataIso < hoje) return { situacao: 'vencido', dias };
  if (dias <= 30) return { situacao: 'alerta', dias };
  return { situacao: '', dias };
}

/** Data e hora como texto. A tela não recebe objetos Date (o Google devolve vazio se houver algum). */
function textoData_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, FUSO, 'dd/MM/yyyy HH:mm');
  const t = String(v || '');
  // Data e hora gravadas como texto ISO (ex.: 2026-11-23T02:54:35.100Z) viram hora de Brasília
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) {
    const d = new Date(t);
    if (!isNaN(d.getTime())) return Utilities.formatDate(d, FUSO, 'dd/MM/yyyy HH:mm');
  }
  return t;
}

function comparaNome_(a, b) {
  return String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true, sensitivity: 'base' });
}

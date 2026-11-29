/**
 * GESTÃO GRANSUL · Fotos do RDO
 *
 * As fotos (já reduzidas no aparelho) ficam na pasta "Gestão GranSul - Fotos RDO" do Drive.
 * A planilha guarda só a referência (rdo_fotos.caminho = id do arquivo) e nunca perde a linha.
 *
 * Limpeza quinzenal (para não lotar o Drive): a cada 15 dias, fotos com mais de 15 dias vão para
 * a lixeira do Drive e a linha em rdo_fotos recebe removida_em. O Relatório do dia em PDF guarda
 * as fotos dentro dele: gere o relatório antes da limpeza para não perder o registro.
 * O gatilho é criado por ativarBackup (Backup.gs).
 */

const PASTA_FOTOS = 'Gestão GranSul - Fotos RDO';
const FOTOS_MAX = 10;
const FOTOS_DIAS_GUARDA = 15;
const FOTO_MAX_BYTES = 4 * 1024 * 1024;

function pastaFotos_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PASTA_FOTOS_ID');
  if (id) {
    try { const p = DriveApp.getFolderById(id); if (!p.isTrashed()) return p; } catch (e) { /* recria abaixo */ }
  }
  const it = DriveApp.getFoldersByName(PASTA_FOTOS);
  const pasta = it.hasNext() ? it.next() : DriveApp.createFolder(PASTA_FOTOS);
  props.setProperty('PASTA_FOTOS_ID', pasta.getId());
  return pasta;
}

/** Grava uma foto (base64 JPEG) no Drive. Devolve { id, legenda }. */
function salvarFotoDrive_(f, p, n) {
  const b64 = String((f && f.base64) || '');
  if (!b64) throw new Error('Foto ' + n + ' vazia.');
  const bytes = Utilities.base64Decode(b64);
  if (bytes.length > FOTO_MAX_BYTES) throw new Error('Foto ' + n + ' muito grande.');
  const nome = nomeRdo_(p.data) + ' - foto ' + n + '.jpg';
  let arquivo;
  try {
    arquivo = pastaFotos_().createFile(Utilities.newBlob(bytes, 'image/jpeg', nome));
  } catch (e) {
    throw new Error('Não foi possível gravar a foto no Drive. O dono do app precisa rodar ativarBackup uma vez no editor. (' + e.message + ')');
  }
  return { id: arquivo.getId(), legenda: String(f.legenda || f.nome || '').slice(0, 200) };
}

/** Foto em base64 para o relatório (ou '' se já foi removida). */
function fotoBase64_(caminho) {
  try {
    const arq = DriveApp.getFileById(caminho);
    if (arq.isTrashed()) return '';
    return Utilities.base64Encode(arq.getBlob().getBytes());
  } catch (e) {
    return '';
  }
}

/** Limpeza quinzenal: fotos com mais de 15 dias vão para a lixeira do Drive; a linha recebe removida_em. */
function limparFotosAntigas() {
  const limite = new Date(Date.now() - FOTOS_DIAS_GUARDA * 86400000);
  const pasta = pastaFotos_();
  const removidos = new Set();
  const it = pasta.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getDateCreated() < limite) { f.setTrashed(true); removidos.add(f.getId()); }
  }
  if (removidos.size) marcarOnde_('rdo_fotos', 'caminho', removidos, 'removida_em', new Date().toISOString());
  PropertiesService.getScriptProperties().setProperty('ULTIMA_LIMPEZA_FOTOS', new Date().toISOString());
  return { removidas: removidos.size };
}

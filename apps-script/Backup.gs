/**
 * GESTÃO GRANSUL · Backup diário da planilha
 *
 * Uma cópia completa da planilha por dia na pasta "Gestão GranSul - Backups" do Drive,
 * com nome "Backup GranSul aaaa-mm-dd". Ficam as 30 mais recentes; as mais antigas vão
 * para a lixeira do Drive (recuperáveis por 30 dias).
 *
 * Como ativar (uma vez, no editor do Apps Script): selecione ativarBackup e clique em Executar.
 * Ele autoriza o Drive (também libera o PDF do Relatório do dia e as fotos do RDO), cria o
 * gatilho diário das 23h, o da limpeza quinzenal das fotos e já faz o primeiro backup.
 *
 * Para restaurar: abra a cópia do dia desejado no Drive e copie as abas necessárias
 * (botão direito na aba → Copiar para → planilha "Gestão GranSul").
 */

const PASTA_BACKUP = 'Gestão GranSul - Backups';
const BACKUP_MANTER = 30;
const BACKUP_HORA = 23;
const BACKUP_PREFIXO = 'Backup GranSul ';

/** Rode uma vez no editor: autoriza o Drive, agenda o backup diário e faz o primeiro. */
function ativarBackup() {
  pastaRelatorios_(); // mesma autorização do Relatório do dia (substitui autorizarDrive)
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'backupDiario')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('backupDiario').timeBased().everyDays(1).atHour(BACKUP_HORA).create();
  // Limpeza quinzenal das fotos do RDO (Fotos.gs), de madrugada
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'limparFotosAntigas')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('limparFotosAntigas').timeBased().everyDays(FOTOS_DIAS_GUARDA).atHour(3).create();
  pastaFotos_();
  return backupDiario();
}

/** Copia a planilha para a pasta de backups e apaga as cópias além das 30 mais recentes. */
function backupDiario() {
  const pasta = pastaBackup_();
  const nome = BACKUP_PREFIXO + Utilities.formatDate(new Date(), FUSO, 'yyyy-MM-dd');
  // Backup repetido no mesmo dia substitui o anterior
  const repetidos = pasta.getFilesByName(nome);
  while (repetidos.hasNext()) repetidos.next().setTrashed(true);
  const id = SpreadsheetApp.getActiveSpreadsheet().getId();
  const copia = DriveApp.getFileById(id).makeCopy(nome, pasta);
  const copias = [];
  const it = pasta.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (/^Backup GranSul \d{4}-\d{2}-\d{2}$/.test(f.getName())) copias.push(f);
  }
  copias.sort((a, b) => b.getName().localeCompare(a.getName()));
  copias.slice(BACKUP_MANTER).forEach((f) => f.setTrashed(true));
  PropertiesService.getScriptProperties().setProperty('ULTIMO_BACKUP', nome);
  return { nome: nome, url: copia.getUrl(), mantidos: Math.min(copias.length, BACKUP_MANTER) };
}

function pastaBackup_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PASTA_BACKUP_ID');
  if (id) {
    try { const p = DriveApp.getFolderById(id); if (!p.isTrashed()) return p; } catch (e) { /* recria abaixo */ }
  }
  const it = DriveApp.getFoldersByName(PASTA_BACKUP);
  const pasta = it.hasNext() ? it.next() : DriveApp.createFolder(PASTA_BACKUP);
  props.setProperty('PASTA_BACKUP_ID', pasta.getId());
  return pasta;
}

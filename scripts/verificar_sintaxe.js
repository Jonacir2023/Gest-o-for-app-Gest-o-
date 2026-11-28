#!/usr/bin/env node
/**
 * Conferência do código do Apps Script antes de publicar.
 * Uso: node scripts/verificar_sintaxe.js   (sai com código 1 se houver erro)
 *
 * 1. Junta todos os .gs num só script, como o Apps Script faz (escopo global
 *    compartilhado), e compila: pega erro de sintaxe e const/let/função
 *    declarada duas vezes em arquivos diferentes.
 * 2. Compila o <script> do Index.html (sem rodar nada).
 * 3. Confere se appsscript.json e .clasp.json são JSON válidos.
 * 4. Confere a proibição do CLAUDE.md: nenhuma ocorrência de "CESBE" no código.
 * 5. Confere se toda função chamada por google.script.run existe no servidor.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'apps-script');
const erros = [];
const ler = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const arquivos = fs.readdirSync(dir);
const gs = arquivos.filter((f) => f.endsWith('.gs')).sort();
const html = arquivos.filter((f) => f.endsWith('.html'));

// 1. Servidor (.gs) como um único escopo global
let juntos = '';
const inicio = [];
gs.forEach((f) => { inicio.push([juntos.split('\n').length, f]); juntos += ler(f) + '\n'; });
const origem = (linha) => {
  let atual = inicio[0];
  inicio.forEach((i) => { if (i[0] <= linha) atual = i; });
  return `${atual[1]}:${linha - atual[0] + 1}`;
};
try {
  new vm.Script(juntos, { filename: 'apps-script/*.gs' });
} catch (e) {
  const m = /:(\d+)/.exec(e.stack || '');
  erros.push(`Servidor (.gs): ${e.message}${m ? ' em ' + origem(Number(m[1])) : ''}`);
}

// 2. Scripts das telas
html.forEach((f) => {
  const txt = ler(f);
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(txt))) {
    const linhaBase = txt.slice(0, m.index).split('\n').length - 1;
    try {
      new vm.Script(m[1], { filename: f, lineOffset: linhaBase });
    } catch (e) {
      const l = /:(\d+)/.exec(e.stack || '');
      erros.push(`${f}: ${e.message}${l ? ' na linha ' + l[1] : ''}`);
    }
  }
});

// 3. JSON
['appsscript.json', '.clasp.json'].forEach((f) => {
  if (!fs.existsSync(path.join(dir, f))) return;
  try { JSON.parse(ler(f)); } catch (e) { erros.push(`${f}: JSON inválido (${e.message})`); }
});

// 4. Proibição CESBE
gs.concat(html).forEach((f) => {
  ler(f).split('\n').forEach((l, i) => {
    if (/cesbe/i.test(l)) erros.push(`${f}:${i + 1}: contém "CESBE" (proibido pelo CLAUDE.md)`);
  });
});

// 5. Chamadas ao servidor que não existem
const funcoesServidor = new Set();
juntos.replace(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/gm, (_, n) => funcoesServidor.add(n));
const ignorar = new Set(['withSuccessHandler', 'withFailureHandler', 'withUserObject']);
html.forEach((f) => {
  const txt = ler(f);
  // Pega a chamada final de cada cadeia: ...).nomeFuncao(  logo após o último handler
  const re = /google\.script\.run\b/g;
  let m;
  while ((m = re.exec(txt))) {
    // percorre a cadeia acompanhando parênteses até achar um .nome( no nível 0
    let i = m.index + m[0].length, nivel = 0;
    while (i < txt.length) {
      const c = txt[i];
      if (c === '(' || c === '{' || c === '[') nivel++;
      else if (c === ')' || c === '}' || c === ']') { if (nivel === 0) break; nivel--; }
      else if (c === ';' && nivel === 0) break;
      else if (c === '.' && nivel === 0) {
        const n = /^\.\s*([A-Za-z_$][\w$]*)\s*\(/.exec(txt.slice(i));
        if (n && !ignorar.has(n[1])) {
          if (!funcoesServidor.has(n[1])) {
            const linha = txt.slice(0, i).split('\n').length;
            erros.push(`${f}:${linha}: google.script.run chama "${n[1]}", que não existe nos .gs`);
          }
          break;
        }
      }
      i++;
    }
  }
});

if (erros.length) {
  console.error('ERROS ENCONTRADOS (' + erros.length + '):');
  erros.forEach((e) => console.error(' - ' + e));
  process.exit(1);
}
console.log(`OK: ${gs.length} arquivo(s) .gs, ${html.length} tela(s), JSON e proibições conferidos; ${funcoesServidor.size} funções no servidor.`);

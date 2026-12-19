'use strict';

/**
 * CapSafe Backend — API REST para persistência das inferências.
 *
 * A persistência atual usa um arquivo JSON com coleções separadas de sessões
 * e caixas delimitadoras, ligadas por `id_sessao` em uma relação 1-N.
 * As regras puras de validação, normalização, histórico e estatísticas ficam
 * em `lib/inference-domain.js`, onde podem ser testadas sem Express ou rede.
 */

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const {
  calculateStats,
  listHistory,
  normalizeInference,
  upsertInference,
  validateInferencePayload,
} = require('./lib/inference-domain');

const PORT = process.env.PORT || 3030;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = process.env.CAPSAFE_DATA_FILE || path.join(DATA_DIR, 'inferences.json');

function carregarBanco() {
  try {
    const dados = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    return {
      sessoes: Array.isArray(dados.sessoes) ? dados.sessoes : [],
      caixas: Array.isArray(dados.caixas) ? dados.caixas : [],
    };
  } catch {
    return { sessoes: [], caixas: [] };
  }
}

function salvarBanco(banco) {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(banco, null, 2), 'utf-8');
}

function caixasDaSessao(banco, idSessao) {
  return banco.caixas
    .filter((caixa) => caixa.id_sessao === idSessao)
    .sort((a, b) => a.id_caixa - b.id_caixa);
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

app.post('/api/inferencia', (req, res) => {
  const erros = validateInferencePayload(req.body);
  if (erros.length) {
    return res.status(400).json({ erro: 'Payload inválido', detalhes: erros });
  }

  const recebidoEm = new Date().toISOString();
  const normalizada = normalizeInference(req.body, recebidoEm);
  const banco = upsertInference(carregarBanco(), normalizada);
  salvarBanco(banco);

  return res.status(201).json({
    mensagem: 'Inferência salva com sucesso',
    id_sessao: normalizada.session.id_sessao,
    total_caixas: normalizada.boxes.length,
    recebido_em: recebidoEm,
  });
});

app.get('/api/inferencia/historico', (req, res) => {
  const historico = listHistory(carregarBanco(), {
    limit: req.query.limite,
    model: req.query.modelo,
  });
  res.json(historico);
});

app.get('/api/inferencia/:id', (req, res) => {
  const banco = carregarBanco();
  const sessao = banco.sessoes.find((item) => item.id_sessao === req.params.id);
  if (!sessao) {
    return res.status(404).json({ erro: 'Sessão não encontrada' });
  }

  return res.json({
    ...sessao,
    caixas_delimitadoras: caixasDaSessao(banco, req.params.id),
  });
});

app.get('/api/inferencia/:id/caixas', (req, res) => {
  const banco = carregarBanco();
  const existe = banco.sessoes.some((item) => item.id_sessao === req.params.id);
  if (!existe) {
    return res.status(404).json({ erro: 'Sessão não encontrada' });
  }

  return res.json(caixasDaSessao(banco, req.params.id));
});

app.delete('/api/inferencia/:id', (req, res) => {
  const banco = carregarBanco();
  const totalAntes = banco.sessoes.length;
  banco.sessoes = banco.sessoes.filter((item) => item.id_sessao !== req.params.id);
  banco.caixas = banco.caixas.filter((item) => item.id_sessao !== req.params.id);

  if (banco.sessoes.length === totalAntes) {
    return res.status(404).json({ erro: 'Sessão não encontrada' });
  }

  salvarBanco(banco);
  return res.json({ mensagem: 'Sessão removida', id_sessao: req.params.id });
});

app.get('/api/stats', (_req, res) => {
  res.json(calculateStats(carregarBanco()));
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', servico: 'CapSafe Backend', versao: '1.0.0' });
});

app.get('/', (_req, res) => {
  res.json({
    servico: 'CapSafe Backend — API REST de inferências',
    endpoints: [
      'POST   /api/inferencia',
      'GET    /api/inferencia/historico?limite=10&modelo=best.onnx',
      'GET    /api/inferencia/:id',
      'GET    /api/inferencia/:id/caixas',
      'DELETE /api/inferencia/:id',
      'GET    /api/stats',
      'GET    /api/health',
    ],
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`CapSafe Backend rodando em http://localhost:${PORT}`);
    console.log(`Persistência: ${DB_FILE}`);
  });
}

module.exports = app;

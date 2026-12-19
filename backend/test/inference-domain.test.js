'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  calculateStats,
  listHistory,
  normalizeInference,
  upsertInference,
  validateInferencePayload,
} = require('../lib/inference-domain');

function validPayload(overrides = {}) {
  return {
    id_sessao: 'sessao_teste_001',
    data_hora: '2026-09-18T23:06:00Z',
    nome_modelo: 'best.onnx',
    tempo_execucao_ms: 850,
    total_objetos: 1,
    confianca_media: 0.9,
    dimensao_imagem: { largura_px: 1080, altura_px: 1920 },
    caixas_delimitadoras: [
      {
        id_caixa: 1,
        rotulo_classe: 'capacete',
        confianca: 0.9,
        largura_px: 120,
        altura_px: 45,
        centroide_x: 210,
        centroide_y: 422.5,
      },
    ],
    ...overrides,
  };
}

test('aceita um payload de inferência válido', () => {
  assert.deepEqual(validateInferencePayload(validPayload()), []);
});

test('rejeita payload ausente e campos obrigatórios inválidos', () => {
  assert.deepEqual(validateInferencePayload(null), ['payload ausente ou inválido']);

  const errors = validateInferencePayload({
    id_sessao: ' ',
    data_hora: 'não é uma data',
    tempo_execucao_ms: -1,
    caixas_delimitadoras: 'não é array',
  });

  assert.match(errors.join('\n'), /id_sessao/);
  assert.match(errors.join('\n'), /data_hora/);
  assert.match(errors.join('\n'), /tempo_execucao_ms/);
  assert.match(errors.join('\n'), /caixas_delimitadoras deve ser array/);
});

test('valida rótulo, centroide, confiança e dimensões das caixas', () => {
  const errors = validateInferencePayload(validPayload({
    caixas_delimitadoras: [
      {
        rotulo_classe: '',
        confianca: 1.2,
        largura_px: -10,
        altura_px: 20,
        centroide_x: '210',
        centroide_y: 100,
      },
    ],
  }));

  assert.match(errors.join('\n'), /rotulo_classe/);
  assert.match(errors.join('\n'), /centroide_x\/centroide_y/);
  assert.match(errors.join('\n'), /confianca deve estar entre 0 e 1/);
  assert.match(errors.join('\n'), /largura_px não pode ser negativo/);
});

test('normaliza sessão e calcula a área quando ela não é enviada', () => {
  const normalized = normalizeInference(validPayload(), '2026-09-18T23:06:05Z');

  assert.equal(normalized.session.id_sessao, 'sessao_teste_001');
  assert.equal(normalized.session.recebido_em, '2026-09-18T23:06:05Z');
  assert.equal(normalized.boxes[0].id_sessao, 'sessao_teste_001');
  assert.equal(normalized.boxes[0].area_px2, 5400);
});

test('aplica valores padrão sem inventar detecções', () => {
  const normalized = normalizeInference({
    id_sessao: 'sessao_sem_caixas',
    data_hora: '2026-09-18T23:06:00Z',
    tempo_execucao_ms: 100,
    caixas_delimitadoras: [],
  }, '2026-09-18T23:06:01Z');

  assert.equal(normalized.session.nome_modelo, 'desconhecido.onnx');
  assert.equal(normalized.session.total_objetos, 0);
  assert.deepEqual(normalized.boxes, []);
});

test('reenviar a mesma sessão substitui sessão e caixas anteriores', () => {
  const first = normalizeInference(validPayload(), '2026-09-18T23:06:05Z');
  const second = normalizeInference(validPayload({
    total_objetos: 1,
    caixas_delimitadoras: [
      {
        id_caixa: 1,
        rotulo_classe: 'cabeca',
        confianca: 0.8,
        largura_px: 60,
        altura_px: 55,
        centroide_x: 300,
        centroide_y: 200,
      },
    ],
  }), '2026-09-18T23:07:05Z');

  const database = upsertInference(
    upsertInference({ sessoes: [], caixas: [] }, first),
    second,
  );

  assert.equal(database.sessoes.length, 1);
  assert.equal(database.caixas.length, 1);
  assert.equal(database.caixas[0].rotulo_classe, 'cabeca');
});

test('histórico ordena da sessão mais recente para a mais antiga e filtra', () => {
  const older = normalizeInference(validPayload({
    id_sessao: 'sessao_antiga',
    data_hora: '2026-09-17T10:00:00Z',
    nome_modelo: 'modelo-a.onnx',
  }));
  const newer = normalizeInference(validPayload({
    id_sessao: 'sessao_nova',
    data_hora: '2026-09-18T10:00:00Z',
    nome_modelo: 'modelo-b.onnx',
  }));
  const database = upsertInference(
    upsertInference({ sessoes: [], caixas: [] }, older),
    newer,
  );

  assert.deepEqual(
    listHistory(database).map((session) => session.id_sessao),
    ['sessao_nova', 'sessao_antiga'],
  );
  assert.deepEqual(
    listHistory(database, { model: 'modelo-a.onnx' }).map((session) => session.id_sessao),
    ['sessao_antiga'],
  );
  assert.equal(listHistory(database, { limit: 1 }).length, 1);
  assert.equal(listHistory(database)[0].caixas_delimitadoras.length, 1);
});

test('estatísticas agregam sessões, objetos, tempo, classes e modelos', () => {
  const first = normalizeInference(validPayload());
  const second = normalizeInference(validPayload({
    id_sessao: 'sessao_teste_002',
    nome_modelo: 'outro.onnx',
    tempo_execucao_ms: 650,
    total_objetos: 2,
    caixas_delimitadoras: [
      {
        id_caixa: 1,
        rotulo_classe: 'cabeca',
        confianca: 0.8,
        largura_px: 60,
        altura_px: 55,
        centroide_x: 300,
        centroide_y: 200,
      },
      {
        id_caixa: 2,
        rotulo_classe: 'pessoa',
        confianca: 0.95,
        largura_px: 240,
        altura_px: 600,
        centroide_x: 500,
        centroide_y: 1000,
      },
    ],
  }));
  const database = upsertInference(
    upsertInference({ sessoes: [], caixas: [] }, first),
    second,
  );

  assert.deepEqual(calculateStats(database), {
    total_sessoes: 2,
    total_objetos: 3,
    tempo_medio_ms: 750,
    por_classe: { capacete: 1, cabeca: 1, pessoa: 1 },
    por_modelo: { 'best.onnx': 1, 'outro.onnx': 1 },
  });
});

test('estatísticas de banco vazio são zeradas', () => {
  assert.deepEqual(calculateStats({ sessoes: [], caixas: [] }), {
    total_sessoes: 0,
    total_objetos: 0,
    tempo_medio_ms: 0,
    por_classe: {},
    por_modelo: {},
  });
});

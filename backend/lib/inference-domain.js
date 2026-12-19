'use strict';

/**
 * Regras puras do domínio de inferências do CapSafe.
 *
 * Este módulo não acessa rede, sistema de arquivos nem Express. Isso permite
 * testar validação, normalização, histórico e estatísticas com o test runner
 * nativo do Node.js, sem Android SDK ou modelo ONNX.
 */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateBox(box, index, errors) {
  const prefix = `caixa[${index}]`;

  if (!isPlainObject(box)) {
    errors.push(`${prefix} deve ser um objeto`);
    return;
  }

  if (!isNonEmptyString(box.rotulo_classe)) {
    errors.push(`${prefix}.rotulo_classe é obrigatório`);
  }

  if (!isFiniteNumber(box.centroide_x) || !isFiniteNumber(box.centroide_y)) {
    errors.push(`${prefix} precisa de centroide_x/centroide_y numéricos`);
  }

  for (const field of ['confianca', 'largura_px', 'altura_px', 'area_px2']) {
    if (box[field] !== undefined && !isFiniteNumber(box[field])) {
      errors.push(`${prefix}.${field} deve ser número finito`);
    }
  }

  if (isFiniteNumber(box.confianca) && (box.confianca < 0 || box.confianca > 1)) {
    errors.push(`${prefix}.confianca deve estar entre 0 e 1`);
  }

  for (const field of ['largura_px', 'altura_px', 'area_px2']) {
    if (isFiniteNumber(box[field]) && box[field] < 0) {
      errors.push(`${prefix}.${field} não pode ser negativo`);
    }
  }
}

function validateInferencePayload(payload) {
  const errors = [];

  if (!isPlainObject(payload)) {
    return ['payload ausente ou inválido'];
  }

  if (!isNonEmptyString(payload.id_sessao)) {
    errors.push('id_sessao é obrigatório (string)');
  }

  if (!isNonEmptyString(payload.data_hora)) {
    errors.push('data_hora é obrigatório (ISO 8601)');
  } else if (Number.isNaN(Date.parse(payload.data_hora))) {
    errors.push('data_hora deve ser uma data ISO 8601 válida');
  }

  if (!isFiniteNumber(payload.tempo_execucao_ms) || payload.tempo_execucao_ms < 0) {
    errors.push('tempo_execucao_ms deve ser número finito maior ou igual a zero');
  }

  if (
    payload.confianca_media !== undefined &&
    (!isFiniteNumber(payload.confianca_media) ||
      payload.confianca_media < 0 ||
      payload.confianca_media > 1)
  ) {
    errors.push('confianca_media deve estar entre 0 e 1');
  }

  if (payload.total_objetos !== undefined &&
      (!Number.isInteger(payload.total_objetos) || payload.total_objetos < 0)) {
    errors.push('total_objetos deve ser inteiro maior ou igual a zero');
  }

  if (payload.dimensao_imagem !== undefined) {
    const dimensions = payload.dimensao_imagem;
    if (
      !isPlainObject(dimensions) ||
      !isFiniteNumber(dimensions.largura_px) ||
      !isFiniteNumber(dimensions.altura_px) ||
      dimensions.largura_px < 0 ||
      dimensions.altura_px < 0
    ) {
      errors.push('dimensao_imagem deve conter largura_px e altura_px numéricas');
    }
  }

  if (!Array.isArray(payload.caixas_delimitadoras)) {
    errors.push('caixas_delimitadoras deve ser array');
  } else {
    payload.caixas_delimitadoras.forEach((box, index) => validateBox(box, index, errors));
  }

  return errors;
}

function normalizeInference(payload, receivedAt = new Date().toISOString()) {
  const boxes = payload.caixas_delimitadoras.map((box, index) => {
    const width = box.largura_px ?? 0;
    const height = box.altura_px ?? 0;

    return {
      id_sessao: payload.id_sessao,
      id_caixa: box.id_caixa ?? index + 1,
      rotulo_classe: box.rotulo_classe,
      confianca: box.confianca ?? 0,
      largura_px: width,
      altura_px: height,
      centroide_x: box.centroide_x,
      centroide_y: box.centroide_y,
      area_px2: box.area_px2 ?? width * height,
    };
  });

  return {
    session: {
      id_sessao: payload.id_sessao,
      data_hora: payload.data_hora,
      nome_modelo: payload.nome_modelo || 'desconhecido.onnx',
      tempo_execucao_ms: payload.tempo_execucao_ms,
      total_objetos: payload.total_objetos ?? boxes.length,
      confianca_media: payload.confianca_media ?? 0,
      dimensao_imagem: payload.dimensao_imagem || { largura_px: 0, altura_px: 0 },
      recebido_em: receivedAt,
    },
    boxes,
  };
}

function upsertInference(database, normalized) {
  const sessionId = normalized.session.id_sessao;

  return {
    sessoes: [
      ...database.sessoes.filter((session) => session.id_sessao !== sessionId),
      normalized.session,
    ],
    caixas: [
      ...database.caixas.filter((box) => box.id_sessao !== sessionId),
      ...normalized.boxes,
    ],
  };
}

function listHistory(database, { limit, model } = {}) {
  let sessions = [...database.sessoes].sort((a, b) =>
    String(b.data_hora).localeCompare(String(a.data_hora)),
  );

  if (model) {
    sessions = sessions.filter((session) => session.nome_modelo === model);
  }

  const numericLimit = Number(limit);
  if (limit !== undefined && Number.isFinite(numericLimit) && numericLimit >= 0) {
    sessions = sessions.slice(0, numericLimit);
  }

  return sessions.map((session) => ({
    ...session,
    sincronizado: true,
    caixas_delimitadoras: database.caixas
      .filter((box) => box.id_sessao === session.id_sessao)
      .sort((a, b) => a.id_caixa - b.id_caixa),
  }));
}

function calculateStats(database) {
  const totalSessions = database.sessoes.length;
  const totalObjects = database.sessoes.reduce(
    (sum, session) => sum + (session.total_objetos || 0),
    0,
  );
  const averageTimeMs = totalSessions === 0
    ? 0
    : Math.round(
        database.sessoes.reduce(
          (sum, session) => sum + (session.tempo_execucao_ms || 0),
          0,
        ) / totalSessions,
      );

  const byClass = {};
  for (const box of database.caixas) {
    byClass[box.rotulo_classe] = (byClass[box.rotulo_classe] || 0) + 1;
  }

  const byModel = {};
  for (const session of database.sessoes) {
    byModel[session.nome_modelo] = (byModel[session.nome_modelo] || 0) + 1;
  }

  return {
    total_sessoes: totalSessions,
    total_objetos: totalObjects,
    tempo_medio_ms: averageTimeMs,
    por_classe: byClass,
    por_modelo: byModel,
  };
}

module.exports = {
  calculateStats,
  listHistory,
  normalizeInference,
  upsertInference,
  validateInferencePayload,
};

/**
 * Developer Mode Engines (D1 - D7)
 * Pure, testable business logic for D365 DevAdmin Hub Developer Mode.
 */

export const STAGE_LABELS = {
  10: 'Pre-Validation (10)',
  20: 'Pre-Operation (20)',
  40: 'Post-Operation (40)'
};

/**
 * D1: Run plugin sandbox simulation in browser against form attributes.
 */
export function simulatePluginExecution({ entityName, message, stage, attributes, steps, customSandboxCode = '' }) {
  const stageNum = Number(stage);
  const matchingSteps = (steps || []).filter((s) => {
    const msgMatch = !message || (s.messageName || '').toLowerCase() === message.toLowerCase();
    const stageMatch = !stageNum || Number(s.stage) === stageNum;
    const entMatch = !entityName || (s.entityName || '').toLowerCase() === entityName.toLowerCase();
    return msgMatch && stageMatch && entMatch;
  });

  const beforeState = {};
  const afterState = {};
  for (const attr of attributes || []) {
    beforeState[attr.name] = attr.value;
    afterState[attr.name] = attr.value;
  }

  const traceLines = [
    `[D1 Sandbox] Entidade: ${entityName || 'N/A'} | Mensagem: ${message} | Etapa: ${STAGE_LABELS[stageNum] || stageNum}`,
    `[D1 Sandbox] Etapas encontradas: ${matchingSteps.length}`
  ];

  const startTime = performance.now();

  for (const step of matchingSteps) {
    traceLines.push(`--> Executando: ${step.pluginType} (Rank ${step.rank || 1})`);
    if (step.filteringAttributes) {
      traceLines.push(`    FilteringAttributes: ${step.filteringAttributes}`);
    }
    if (step.images && step.images.length) {
      for (const img of step.images) {
        traceLines.push(`    Image [${img.name}] (${img.imagetype === 0 ? 'Pre' : 'Post'}): ${img.attributes}`);
      }
    }

    // Simulate common validation/mutation patterns based on step metadata
    if (step.pluginType.toLowerCase().includes('validatecreditlimit')) {
      const limit = Number(afterState.creditlimit || 0);
      if (limit > 500000) {
        afterState.creditonhold = true;
        traceLines.push(`    [ALERTA] Limite (${limit}) > 500.000: creditonhold alterado para true.`);
      } else {
        traceLines.push(`    [OK] Limite (${limit}) dentro da alçada.`);
      }
    }
    if (step.pluginType.toLowerCase().includes('assigndefaultscore') && message === 'Create') {
      if (afterState.new_vipscore === undefined || afterState.new_vipscore === null) {
        afterState.new_vipscore = 50;
        traceLines.push(`    [MUTAÇÃO] new_vipscore inicializado com 50.`);
      }
    }
  }

  if (customSandboxCode && customSandboxCode.trim()) {
    try {
      const sandboxLog = [];
      const fn = new Function('target', 'preImage', 'trace', `"use strict"; ${customSandboxCode}`);
      fn(afterState, beforeState, (msg) => sandboxLog.push(String(msg)));
      sandboxLog.forEach((l) => traceLines.push(`    [Custom] ${l}`));
    } catch (err) {
      traceLines.push(`    [ERRO SANDBOX] ${err.message}`);
    }
  }

  const durationMs = Math.max(1, Math.round(performance.now() - startTime));
  traceLines.push(`[D1 Sandbox] Concluído em ${durationMs}ms.`);

  const attributeDiffs = Object.keys(beforeState).map((key) => ({
    name: key,
    before: beforeState[key],
    after: afterState[key],
    changed: JSON.stringify(beforeState[key]) !== JSON.stringify(afterState[key])
  }));

  return {
    matchingSteps,
    traceLog: traceLines.join('\n'),
    attributeDiffs,
    durationMs
  };
}

/**
 * D3: Side-by-side Metadata Diff between Environment A and Environment B.
 */
export function computeMetadataDiff(envA, envB) {
  const mapA = new Map((envA?.attributes || []).map((a) => [a.logicalName, a]));
  const mapB = new Map((envB?.attributes || []).map((a) => [a.logicalName, a]));
  const allKeys = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();

  const rows = [];
  const summary = { total: allKeys.length, addedInB: 0, removedInB: 0, modified: 0, identical: 0 };

  for (const key of allKeys) {
    const a = mapA.get(key) || null;
    const b = mapB.get(key) || null;

    if (a && !b) {
      summary.removedInB++;
      rows.push({ logicalName: key, status: 'only_a', a, b: null, diffs: ['Ausente no Ambiente B'] });
      continue;
    }
    if (!a && b) {
      summary.addedInB++;
      rows.push({ logicalName: key, status: 'only_b', a: null, b, diffs: ['Novo no Ambiente B'] });
      continue;
    }

    const diffs = [];
    if (a.type !== b.type) diffs.push(`Tipo: ${a.type} → ${b.type}`);
    if (a.displayName !== b.displayName) diffs.push(`Exibição: "${a.displayName}" → "${b.displayName}"`);
    if (a.requiredLevel !== b.requiredLevel) diffs.push(`Obrigatório: ${a.requiredLevel} → ${b.requiredLevel}`);
    if (JSON.stringify(a.events || []) !== JSON.stringify(b.events || [])) {
      diffs.push(`Eventos: ${(a.events || []).length} → ${(b.events || []).length}`);
    }

    if (diffs.length > 0) {
      summary.modified++;
      rows.push({ logicalName: key, status: 'modified', a, b, diffs });
    } else {
      summary.identical++;
      rows.push({ logicalName: key, status: 'identical', a, b, diffs: [] });
    }
  }

  return { summary, rows };
}

/**
 * D4: Build Reverse Dependency Chain from a Plugin Trace Log error.
 */
export function buildReverseDependencyChain(traceLog, steps = []) {
  if (!traceLog) return [];

  const matchedStep = steps.find(
    (s) =>
      (s.pluginType && traceLog.typename && s.pluginType.toLowerCase() === traceLog.typename.toLowerCase()) ||
      (s.messageName === traceLog.messagename && s.entityName === traceLog.primaryentity)
  );

  const rawText = `${traceLog.exceptiondetails || ''} ${traceLog.messageblock || ''}`;
  const fieldMatches = new Set();
  if (matchedStep?.filteringAttributes) {
    matchedStep.filteringAttributes.split(',').map((f) => f.trim()).filter(Boolean).forEach((f) => fieldMatches.add(f));
  }
  const bracketRegex = /(?:Target|PreImage|PostImage)\[([a-z0-9_]+)\]/gi;
  let m;
  while ((m = bracketRegex.exec(rawText)) !== null) {
    fieldMatches.add(m[1]);
  }

  const imagesLabel = matchedStep?.images?.length
    ? matchedStep.images.map((i) => `${i.name} (${i.attributes})`).join(', ')
    : 'Nenhuma imagem registrada';

  return [
    {
      id: 'node-error',
      type: 'Erro (Trace Log)',
      title: traceLog.exceptiondetails ? traceLog.exceptiondetails.split(':').slice(-1)[0].trim().slice(0, 90) : 'Execução registrada',
      detail: `Trace ID: ${traceLog.plugintracelogid} | Duração: ${traceLog.performanceexecutionduration || 0}ms | Depth: ${traceLog.depth || 1}`,
      targetTab: 'd4'
    },
    {
      id: 'node-message',
      type: 'Mensagem',
      title: `${traceLog.messagename || 'Update'} (${traceLog.primaryentity || 'entity'})`,
      detail: `Entidade primária: ${traceLog.primaryentity || 'N/A'}`,
      targetTab: 'd1'
    },
    {
      id: 'node-step',
      type: 'Etapa (Step)',
      title: matchedStep ? matchedStep.name : `Step ${traceLog.messagename} em ${traceLog.primaryentity}`,
      detail: matchedStep ? `Estágio: ${STAGE_LABELS[matchedStep.stage] || matchedStep.stage} | Rank: ${matchedStep.rank}` : 'Etapa inferida pelo Trace Log',
      targetTab: 'd1'
    },
    {
      id: 'node-class',
      type: 'Classe de Plugin',
      title: traceLog.typename || 'PluginType',
      detail: matchedStep ? `ID da Etapa: ${matchedStep.sdkmessageprocessingstepid}` : 'Assembly registrado no Dataverse',
      targetTab: 'd1'
    },
    {
      id: 'node-image',
      type: 'Imagem Pré/Pós',
      title: matchedStep?.images?.length ? `${matchedStep.images.length} imagem(ns)` : 'Sem imagens',
      detail: imagesLabel,
      targetTab: 'd3'
    },
    {
      id: 'node-fields',
      type: 'Campos de Entidade',
      title: fieldMatches.size ? Array.from(fieldMatches).join(', ') : 'Campos não especificados',
      detail: `Clique para inspecionar camadas ou metadados destes campos`,
      fields: Array.from(fieldMatches),
      targetTab: 'd3'
    }
  ];
}

/**
 * D5: Extract serializable field values from form attributes for Scenario Recipes.
 */
export function extractRecipeFields(attributes = []) {
  const fields = {};
  for (const attr of attributes) {
    if (attr.value !== null && attr.value !== undefined && attr.value !== '') {
      fields[attr.name] = attr.value;
    }
  }
  return fields;
}

/**
 * D6: Validate & format FetchXML.
 */
export function validateFetchXml(xml) {
  const trimmed = (xml || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'FetchXML vazio.' };
  }
  if (!/<fetch[\s>]/i.test(trimmed) || !/<\/fetch>/i.test(trimmed)) {
    return { valid: false, error: 'O FetchXML deve conter a tag raiz <fetch>...</fetch>.' };
  }
  if (!/<entity\s+name=["'][^"']+["']/i.test(trimmed)) {
    return { valid: false, error: 'Falta <entity name="..."> dentro do <fetch>.' };
  }
  return { valid: true, error: null };
}

export function formatFetchXml(xml) {
  const cleaned = (xml || '').replace(/>\s+</g, '><').trim();
  let formatted = '';
  let indent = 0;
  const tokens = cleaned.replace(/(>)(<)(\/*)/g, '$1\n$2$3').split('\n');
  for (const token of tokens) {
    if (/^<\/\w/.test(token)) {
      indent = Math.max(0, indent - 1);
    }
    formatted += '  '.repeat(indent) + token + '\n';
    if (/^<\w[^>]*[^/]>.*$/.test(token) && !/<\/\w+>$/.test(token)) {
      indent++;
    }
  }
  return formatted.trim();
}

/**
 * D7: Form Performance Analyzer.
 */
export function analyzeFormPerformance(perf) {
  if (!perf) {
    return { score: 'N/A', bottlenecks: ['Nenhuma métrica de formulário capturada.'], metrics: null };
  }

  const bottlenecks = [];
  if (perf.loadTimeMs && perf.loadTimeMs > 2500) {
    bottlenecks.push(`Tempo de carregamento alto (${perf.loadTimeMs}ms > 2500ms).`);
  }
  if (perf.tabCount > 5) {
    bottlenecks.push(`Muitas abas (${perf.tabCount}). Considere recolher abas secundárias por padrão.`);
  }
  if (perf.controlCount > 50) {
    bottlenecks.push(`Excesso de controles no formulário (${perf.controlCount} > 50).`);
  }
  if (perf.subgridCount > 3) {
    bottlenecks.push(`${perf.subgridCount} subgrids carregando simultaneamente. Mova subgrids pesados para abas recolhidas.`);
  }
  if (perf.webResourceCount > 2) {
    bottlenecks.push(`${perf.webResourceCount} Web Resources/IFrames detectados (impacto direto no DOM).`);
  }

  const score = bottlenecks.length === 0 ? 'Ótimo (A)' : bottlenecks.length <= 2 ? 'Atenção (B)' : 'Crítico (C)';
  return { score, bottlenecks, metrics: perf };
}

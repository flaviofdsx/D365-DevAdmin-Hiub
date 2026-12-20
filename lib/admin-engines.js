/**
 * Admin Mode Engines (A1 - A7)
 * Pure, testable business logic for D365 DevAdmin Hub Admin Mode.
 */

const DEPTH_RANK = {
  None: 0,
  User: 1,
  BusinessUnit: 2,
  ParentChildBU: 3,
  Organization: 4
};

/**
 * A1: Diagnose permission gaps and build visual permission path.
 */
export function analyzePermissionGap({ user, roles, entity, operation }) {
  const pathNodes = [
    { type: 'Usuário', label: user?.fullname || 'Usuário', detail: user?.internalemailaddress || '' }
  ];

  const grants = [];
  let maxRank = 0;
  let maxDepth = 'None';

  for (const role of roles || []) {
    const entPrivs = role.privileges?.[entity] || {};
    const depth = entPrivs[operation] || 'None';
    const rank = DEPTH_RANK[depth] || 0;

    grants.push({
      roleId: role.roleid,
      roleName: role.name,
      source: role.source || 'Direct User Role',
      depth,
      granted: rank > 0
    });

    if (rank > maxRank) {
      maxRank = rank;
      maxDepth = depth;
    }
  }

  const hasAccess = maxRank > 0;
  const restrictionOrigin = hasAccess
    ? maxDepth === 'Organization'
      ? 'Sem restrição (Acesso Organizacional)'
      : `Escopo limitado a "${maxDepth}" pelas funções atribuídas`
    : 'Privilégio ausente em todas as funções diretas e de equipe (e nenhum compartilhamento POA detectado)';

  pathNodes.push({
    type: 'Funções / Equipes',
    label: `${(roles || []).length} função(ões) avaliada(s)`,
    detail: grants.map((g) => `${g.roleName} [${g.source}]: ${g.depth}`).join(' | ')
  });

  pathNodes.push({
    type: 'Privilégio Alvo',
    label: `${entity}.${operation}`,
    detail: hasAccess ? `Concedido (Nível: ${maxDepth})` : 'NEGADO (None)',
    status: hasAccess ? 'ok' : 'missing'
  });

  return {
    hasAccess,
    effectiveDepth: maxDepth,
    restrictionOrigin,
    grants,
    pathNodes
  };
}

/**
 * A1: Simulate removing a role ("se remover esta função, quais funcionalidades o usuário perderá").
 */
export function simulateRoleRemoval({ roles, roleIdToRemove }) {
  const remaining = (roles || []).filter((r) => r.roleid !== roleIdToRemove);
  const removedRole = (roles || []).find((r) => r.roleid === roleIdToRemove);
  if (!removedRole) {
    return { removedRoleName: null, lostCapabilities: [], downgradedCapabilities: [] };
  }

  const lostCapabilities = [];
  const downgradedCapabilities = [];

  const allEntities = new Set();
  (roles || []).forEach((r) => Object.keys(r.privileges || {}).forEach((e) => allEntities.add(e)));

  for (const entity of allEntities) {
    const ops = new Set();
    (roles || []).forEach((r) => Object.keys(r.privileges?.[entity] || {}).forEach((op) => ops.add(op)));

    for (const op of ops) {
      const beforeMax = Math.max(0, ...(roles || []).map((r) => DEPTH_RANK[r.privileges?.[entity]?.[op] || 'None'] || 0));
      const afterMax = Math.max(0, ...remaining.map((r) => DEPTH_RANK[r.privileges?.[entity]?.[op] || 'None'] || 0));

      if (beforeMax > 0 && afterMax === 0) {
        lostCapabilities.push({ entity, operation: op, beforeDepth: rankToDepth(beforeMax), afterDepth: 'None' });
      } else if (beforeMax > afterMax) {
        downgradedCapabilities.push({ entity, operation: op, beforeDepth: rankToDepth(beforeMax), afterDepth: rankToDepth(afterMax) });
      }
    }
  }

  return {
    removedRoleName: removedRole.name,
    lostCapabilities,
    downgradedCapabilities
  };
}

function rankToDepth(rank) {
  return Object.keys(DEPTH_RANK).find((k) => DEPTH_RANK[k] === rank) || 'None';
}

/**
 * A2: Business Rule / Workflow Impact Analysis before disabling/modifying.
 */
export function analyzeBusinessRuleImpact(rule) {
  if (!rule) return null;
  const fields = rule.referencedFields || [];
  const forms = rule.referencedForms || [];
  const views = rule.referencedViews || [];

  const summary = `Após desativar "${rule.name}", ${fields.length} campo(s) (${fields.join(', ')}) em ${forms.length} formulário(s) perderão validação/lógica automática.`;

  return {
    ruleId: rule.workflowid,
    ruleName: rule.name,
    entity: rule.primaryentity,
    summary,
    fields,
    forms,
    views,
    riskLevel: forms.length >= 3 || fields.length >= 3 ? 'Alto' : 'Moderado'
  };
}

/**
 * A3: Solution Layer Inspection & Unmanaged Layer Removal Preview.
 */
export function previewUnmanagedLayerRemoval(layers = [], componentName = '') {
  const sorted = [...layers].sort((a, b) => (a.order || 0) - (b.order || 0));
  const unmanaged = sorted.filter((l) => !l.isManaged || l.msdyn_name === 'Active');
  const targetManaged = [...sorted].reverse().find((l) => l.isManaged && l.msdyn_name !== 'Active') || null;

  return {
    componentName,
    hasUnmanagedLayer: unmanaged.length > 0,
    layers: sorted,
    unmanagedLayer: unmanaged[0] || null,
    resultingState: targetManaged
      ? `O componente voltará ao estado da solução gerenciada "${targetManaged.msdyn_solutionname}": ${targetManaged.changes}`
      : 'Sem camada gerenciada inferior; o componente retornará ao padrão de sistema.'
  };
}

/**
 * A4: Environment Config Consistency Check & Remediation Script Export.
 */
export function compareEnvironmentConfigs(configType, itemsA = [], itemsB = []) {
  const mapA = new Map(itemsA.map((i) => [i.key, i]));
  const mapB = new Map(itemsB.map((i) => [i.key, i]));
  const keys = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();

  const diffs = [];
  for (const key of keys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (a && !b) {
      diffs.push({ key, status: 'missing_in_b', valueA: a.value, valueB: null });
    } else if (!a && b) {
      diffs.push({ key, status: 'extra_in_b', valueA: null, valueB: b.value });
    } else if (JSON.stringify(a.value) !== JSON.stringify(b.value)) {
      diffs.push({ key, status: 'mismatch', valueA: a.value, valueB: b.value });
    }
  }

  const scriptLines = [
    `# Script de Correção D365 DevAdmin Hub (${configType})`,
    `# Gerado em: ${new Date().toISOString()}`,
    ''
  ];

  for (const d of diffs) {
    if (d.status === 'missing_in_b') {
      scriptLines.push(`# [CRIAR NO DESTINO] ${d.key} => ${JSON.stringify(d.valueA)}`);
    } else if (d.status === 'mismatch') {
      scriptLines.push(`# [ATUALIZAR NO DESTINO] ${d.key}: "${d.valueB}" -> "${d.valueA}"`);
    } else if (d.status === 'extra_in_b') {
      scriptLines.push(`# [REVISAR EXTRA NO DESTINO] ${d.key} (${JSON.stringify(d.valueB)})`);
    }
  }

  return {
    configType,
    diffCount: diffs.length,
    diffs,
    remediationScript: scriptLines.join('\n')
  };
}

/**
 * A5: Bulk Delete Cascade Impact Preview & CSV Export.
 */
export function calculateBulkDeleteImpact({ entityName, primaryCount, cascadeRelations = [] }) {
  const breakdown = cascadeRelations.map((rel) => ({
    relatedEntity: rel.relatedEntity,
    relationship: rel.relationship,
    behavior: rel.behavior || 'Cascade',
    estimatedCount: typeof rel.exactCount === 'number'
      ? rel.exactCount
      : Math.round(primaryCount * (rel.avgRatio || 1))
  }));

  const totalCascade = breakdown.reduce((sum, b) => sum + b.estimatedCount, 0);
  const summaryParts = breakdown.map((b) => `${b.estimatedCount.toLocaleString('pt-BR')} ${b.relatedEntity}`);
  const summaryText = `Excluir ${primaryCount.toLocaleString('pt-BR')} ${entityName} excluirá simultaneamente ${summaryParts.join(', ')} (Total em cascata: ${totalCascade.toLocaleString('pt-BR')} registros).`;

  return {
    entityName,
    primaryCount,
    totalCascade,
    breakdown,
    summaryText
  };
}

export function exportImpactToCsv(impact) {
  const header = 'Entidade,Relacionamento,Comportamento,Registros_Afetados';
  const rows = [
    `${impact.entityName},(Registro Principal),Delete,${impact.primaryCount}`,
    ...(impact.breakdown || []).map((b) => `${b.relatedEntity},${b.relationship},${b.behavior},${b.estimatedCount}`)
  ];
  return [header, ...rows].join('\n');
}

/**
 * A6: Admin Toolbox 1-Click Links.
 */
export function getAdminToolboxLinks(orgUrl = 'https://org.crm.dynamics.com') {
  const cleanUrl = (orgUrl || 'https://org.crm.dynamics.com').replace(/\/+$/, '');
  return [
    { id: 'ppac', label: 'Power Platform Admin Center (PPAC)', url: 'https://admin.powerplatform.microsoft.com/', icon: '⚙️' },
    { id: 'solutions', label: 'Soluções (Solutions)', url: `${cleanUrl}/main.aspx?etn=solution&pagetype=entitylist`, icon: '📦' },
    { id: 'advfind', label: 'Localização Avançada (Advanced Find)', url: `${cleanUrl}/main.aspx?pagetype=advancedfind`, icon: '🔍' },
    { id: 'security', label: 'Segurança (Users & Roles)', url: `${cleanUrl}/main.aspx?etn=systemuser&pagetype=entitylist`, icon: '🛡️' },
    { id: 'sysjobs', label: 'Trabalhos do Sistema (System Jobs)', url: `${cleanUrl}/main.aspx?etn=asyncoperation&pagetype=entitylist`, icon: '⏱️' },
    { id: 'mailboxes', label: 'Caixas de Correio (Mailboxes)', url: `${cleanUrl}/main.aspx?etn=mailbox&pagetype=entitylist`, icon: '✉️' },
    { id: 'tracelogs', label: 'Plugin Trace Logs', url: `${cleanUrl}/main.aspx?etn=plugintracelog&pagetype=entitylist`, icon: '📜' }
  ];
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getActiveMode, setActiveMode, saveScenarioRecipe, getScenarioRecipes, deleteScenarioRecipe
} from '../lib/storage.js';
import {
  DEMO_FORM_CONTEXT, DEMO_PLUGIN_STEPS, DEMO_TRACE_LOGS, DEMO_USER_ROLES,
  DEMO_USERS, DEMO_SOLUTION_LAYERS, DEMO_BUSINESS_RULES, DEMO_METADATA_ENV_A, DEMO_METADATA_ENV_B
} from '../lib/demo-provider.js';
import {
  simulatePluginExecution, computeMetadataDiff, buildReverseDependencyChain,
  extractRecipeFields, validateFetchXml, formatFetchXml, analyzeFormPerformance
} from '../lib/dev-engines.js';
import {
  analyzePermissionGap, simulateRoleRemoval, analyzeBusinessRuleImpact,
  previewUnmanagedLayerRemoval, compareEnvironmentConfigs,
  calculateBulkDeleteImpact, exportImpactToCsv, getAdminToolboxLinks
} from '../lib/admin-engines.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Manifest V3 structure and referenced files exist', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'D365 DevAdmin Hub');
  assert.ok(manifest.permissions.includes('sidePanel'));
  assert.ok(manifest.permissions.includes('contextMenus'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.side_panel.default_path)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));

  for (const iconRel of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(ROOT, iconRel)), `Missing icon: ${iconRel}`);
  }
  for (const cs of manifest.content_scripts) {
    for (const jsFile of cs.js) {
      assert.ok(fs.existsSync(path.join(ROOT, jsFile)), `Missing content script: ${jsFile}`);
    }
  }
});

test('Storage persists mode and scenario recipes (D5)', async () => {
  await setActiveMode('admin');
  assert.equal(await getActiveMode(), 'admin');
  await setActiveMode('developer');
  assert.equal(await getActiveMode(), 'developer');

  const saved = await saveScenarioRecipe('account', {
    name: 'Conta Teste',
    fields: { name: 'Acme', creditlimit: 250000 }
  });
  const list = await getScenarioRecipes('account');
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Conta Teste');

  const afterDel = await deleteScenarioRecipe('account', saved.id);
  assert.equal(afterDel.length, 0);
});

test('D1: Plugin sandbox detects creditlimit mutation & trace', () => {
  const attrs = structuredClone(DEMO_FORM_CONTEXT.attributes);
  attrs.find((a) => a.name === 'creditlimit').value = 750000;

  const res = simulatePluginExecution({
    entityName: 'account',
    message: 'Update',
    stage: 20,
    attributes: attrs,
    steps: DEMO_PLUGIN_STEPS
  });

  assert.equal(res.matchingSteps.length, 1);
  assert.ok(res.traceLog.includes('ValidateCreditLimit'));
  const holdDiff = res.attributeDiffs.find((d) => d.name === 'creditonhold');
  assert.equal(holdDiff.changed, true);
  assert.equal(holdDiff.after, true);
});

test('D3 & D4: Metadata diff and reverse dependency chain', () => {
  const diff = computeMetadataDiff(DEMO_METADATA_ENV_A, DEMO_METADATA_ENV_B);
  assert.ok(diff.summary.modified >= 1);
  assert.equal(diff.summary.addedInB, 1);
  assert.equal(diff.summary.removedInB, 1);

  const chain = buildReverseDependencyChain(DEMO_TRACE_LOGS[0], DEMO_PLUGIN_STEPS);
  assert.equal(chain.length, 6);
  assert.ok(chain[5].fields.includes('creditlimit'));
});

test('D5, D6, D7: Recipe extraction, FetchXML validation, Performance', () => {
  const fields = extractRecipeFields(DEMO_FORM_CONTEXT.attributes);
  assert.equal(fields.name, 'Contoso Brasil Ltda');

  assert.equal(validateFetchXml('<fetch><entity name="account"></entity></fetch>').valid, true);
  assert.equal(validateFetchXml('<entity name="account"></entity>').valid, false);
  assert.ok(formatFetchXml('<fetch><entity name="account"><attribute name="name"/></entity></fetch>').includes('\n'));

  const perf = analyzeFormPerformance(DEMO_FORM_CONTEXT.performance);
  assert.ok(perf.bottlenecks.length >= 1);
});

test('A1: Permission gap diagnosis and role removal simulation', () => {
  const user = DEMO_USERS[1];
  const roles = DEMO_USER_ROLES[user.systemuserid];

  const diagDelete = analyzePermissionGap({ user, roles, entity: 'account', operation: 'Delete' });
  assert.equal(diagDelete.hasAccess, false);

  const diagRead = analyzePermissionGap({ user, roles, entity: 'account', operation: 'Read' });
  assert.equal(diagRead.hasAccess, true);
  assert.equal(diagRead.effectiveDepth, 'Organization');

  const sim = simulateRoleRemoval({ roles, roleIdToRemove: 'role-salesperson' });
  assert.ok(sim.lostCapabilities.some((c) => c.entity === 'account' && c.operation === 'Write'));
  assert.ok(sim.downgradedCapabilities.length >= 0);
});

test('A2, A3, A4, A5, A6: Admin impact, layers, consistency, bulk delete, toolbox', () => {
  const brImpact = analyzeBusinessRuleImpact(DEMO_BUSINESS_RULES[0]);
  assert.equal(brImpact.riskLevel, 'Alto');
  assert.ok(brImpact.summary.includes('3 formulário(s)'));

  const layerPreview = previewUnmanagedLayerRemoval(DEMO_SOLUTION_LAYERS, 'creditlimit');
  assert.equal(layerPreview.hasUnmanagedLayer, true);
  assert.ok(layerPreview.resultingState.includes('ContosoCore'));

  const cfg = compareEnvironmentConfigs('EnvVars', [{ key: 'A', value: '1' }], [{ key: 'A', value: '2' }]);
  assert.equal(cfg.diffCount, 1);
  assert.ok(cfg.remediationScript.includes('ATUALIZAR NO DESTINO'));

  const bulk = calculateBulkDeleteImpact({
    entityName: 'account',
    primaryCount: 500,
    cascadeRelations: [
      { relatedEntity: 'contact', relationship: 'rel1', avgRatio: 2.4 },
      { relatedEntity: 'activitypointer', relationship: 'rel2', avgRatio: 6.8 },
      { relatedEntity: 'opportunity', relationship: 'rel3', avgRatio: 0.16 }
    ]
  });
  assert.equal(bulk.totalCascade, 4680);
  const csv = exportImpactToCsv(bulk);
  assert.ok(csv.includes('account,(Registro Principal),Delete,500'));

  const links = getAdminToolboxLinks('https://contoso.crm.dynamics.com');
  assert.equal(links.length, 7);
});

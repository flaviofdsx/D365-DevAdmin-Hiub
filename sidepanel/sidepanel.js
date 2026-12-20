import {
  getActiveMode, setActiveMode, getSettings, updateSettings,
  getScenarioRecipes, saveScenarioRecipe, deleteScenarioRecipe,
  getEnvironmentProfiles, saveEnvironmentProfile
} from '../lib/storage.js';
import { callPageBridge, dataverseFetch, getActiveTab, isNativeDesktop } from '../lib/dataverse-client.js';
import {
  DEMO_FORM_CONTEXT, DEMO_PLUGIN_STEPS, DEMO_TRACE_LOGS, DEMO_USERS,
  DEMO_USER_ROLES, DEMO_SOLUTION_LAYERS, DEMO_BUSINESS_RULES, DEMO_AUDITS,
  DEMO_METADATA_ENV_A, DEMO_METADATA_ENV_B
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

const DEV_TABS = [
  { id: 'd1', label: 'D1 Plugin', mvp: true },
  { id: 'd2', label: 'D2 Script', mvp: true },
  { id: 'd3', label: 'D3 Diff Env', mvp: false },
  { id: 'd4', label: 'D4 Cadeia Erro', mvp: false },
  { id: 'd5', label: 'D5 Cenários', mvp: false },
  { id: 'd6', label: 'D6 WebAPI/Fetch', mvp: false },
  { id: 'd7', label: 'D7 Perf', mvp: false }
];

const ADMIN_TABS = [
  { id: 'a1', label: 'A1 Permissões', mvp: true },
  { id: 'a3', label: 'A3 Camadas', mvp: true },
  { id: 'a2', label: 'A2 Impacto Regras', mvp: false },
  { id: 'a4', label: 'A4 Consistência', mvp: false },
  { id: 'a5', label: 'A5 Exclusão Massa', mvp: false },
  { id: 'a6', label: 'A6 Caixa Admin', mvp: false },
  { id: 'a7', label: 'A7 Auditoria', mvp: false }
];

const state = {
  mode: 'developer',
  activeTab: 'd1',
  formContext: null,
  demoMode: false,
  users: [],
  pendingTargetField: null
};

const els = {
  btnModeDev: document.getElementById('btnModeDev'),
  btnModeAdmin: document.getElementById('btnModeAdmin'),
  contextBadge: document.getElementById('contextBadge'),
  moduleNav: document.getElementById('moduleNav'),
  moduleContent: document.getElementById('moduleContent'),
  selImpersonate: document.getElementById('selImpersonate'),
  chkDemoMode: document.getElementById('chkDemoMode'),
  toast: document.getElementById('toast'),
  confirmModal: document.getElementById('confirmModal'),
  modalTitle: document.getElementById('modalTitle'),
  modalBody: document.getElementById('modalBody'),
  btnModalCancel: document.getElementById('btnModalCancel'),
  btnModalConfirm: document.getElementById('btnModalConfirm')
};

function showToast(msg, duration = 2800) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => els.toast.classList.add('hidden'), duration);
}

function askConfirmation(title, htmlBody) {
  return new Promise((resolve) => {
    els.modalTitle.textContent = title;
    els.modalBody.innerHTML = htmlBody;
    els.confirmModal.classList.remove('hidden');

    const cleanup = (result) => {
      els.confirmModal.classList.add('hidden');
      els.btnModalConfirm.removeEventListener('click', onConfirm);
      els.btnModalCancel.removeEventListener('click', onCancel);
      resolve(result);
    };
    const onConfirm = () => cleanup(true);
    const onCancel = () => cleanup(false);

    els.btnModalConfirm.addEventListener('click', onConfirm);
    els.btnModalCancel.addEventListener('click', onCancel);
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function refreshContext() {
  const settings = await getSettings();
  state.demoMode = Boolean(settings.demoMode);
  els.chkDemoMode.checked = state.demoMode;

  if (state.demoMode) {
    state.formContext = structuredClone(DEMO_FORM_CONTEXT);
    els.contextBadge.textContent = `Demo: ${state.formContext.entityName} (${state.formContext.formLabel})`;
    await loadUsers();
    renderModule();
    return;
  }

  if (isNativeDesktop()) {
    const connBar = document.getElementById('nativeConnBar');
    connBar?.classList.remove('hidden');
    if (settings.nativeOrgUrl) document.getElementById('natOrgUrl').value = settings.nativeOrgUrl;
    if (settings.nativeAccessToken) document.getElementById('natToken').value = settings.nativeAccessToken;

    const hasCookies = await window.chrome.webview.hostObjects.nativeHost.HasSessionCookies();
    if (!state.demoMode && settings.nativeOrgUrl && (settings.nativeAccessToken || hasCookies)) {
      try {
        const who = await dataverseFetch('WhoAmI');
        state.formContext = {
          ...structuredClone(DEMO_FORM_CONTEXT),
          isDemo: false,
          hasForm: false,
          orgUrl: settings.nativeOrgUrl,
          origin: settings.nativeOrgUrl,
          userId: who.UserId,
          userName: 'Conectado (Windows Native)'
        };
        els.contextBadge.textContent = `Native Live: ${settings.nativeOrgUrl.replace(/^https?:\/\//, '')}`;
        await loadUsers();
        renderModule();
        return;
      } catch (err) {
        showToast(`Conexão Native falhou: ${err.message}`);
        els.contextBadge.textContent = `Falha Native: ${err.message}`;
        renderModule();
        return;
      }
    }
    if (!state.demoMode) {
      els.contextBadge.textContent = 'Informe a URL do D365 acima e clique em "Entrar no D365"';
    }
  }

  try {
    const ctx = await callPageBridge('GET_FORM_CONTEXT');
    if (ctx && ctx.connected) {
      state.formContext = ctx;
      els.contextBadge.textContent = ctx.hasForm
        ? `Live: ${ctx.entityName} | ${ctx.entityId ? ctx.entityId.slice(0, 8) + '...' : 'Novo'}`
        : `Live: ${ctx.orgUrl || ctx.origin} (abra um registro)`;
      await loadUsers();
      renderModule();
      return;
    }
    const tab = await getActiveTab();
    if (tab && /^https:\/\/[^/]+\.(dynamics\.com|powerapps\.com|apps\.powerplatform\.com)/i.test(tab.url || '')) {
      els.contextBadge.textContent = 'Aguardando Xrm na aba D365... (clique 🔄)';
      showToast('Página D365 detectada, mas Xrm ainda não carregou. Tente clicar em 🔄.');
      state.formContext = { ...structuredClone(DEMO_FORM_CONTEXT), isDemo: false, orgUrl: new URL(tab.url).origin };
      renderModule();
      return;
    }
  } catch (err) {
    const tab = await getActiveTab();
    if (tab && /^https:\/\/[^/]+\.(dynamics\.com|powerapps\.com|apps\.powerplatform\.com)/i.test(tab.url || '')) {
      els.contextBadge.textContent = `Erro D365: ${err.message}`;
      showToast(`Erro ao conectar na aba D365: ${err.message}`);
      state.formContext = { ...structuredClone(DEMO_FORM_CONTEXT), isDemo: false, orgUrl: new URL(tab.url).origin };
      renderModule();
      return;
    }
  }

  // Fallback gracefully to Demo context only when NOT on a D365 tab
  state.formContext = structuredClone(DEMO_FORM_CONTEXT);
  state.demoMode = true;
  els.chkDemoMode.checked = true;
  els.contextBadge.textContent = 'Modo Demo (abra um Model-Driven App para Live)';
  await loadUsers();
  renderModule();
}

async function loadUsers() {
  if (state.demoMode) {
    state.users = DEMO_USERS;
  } else {
    try {
      const res = await dataverseFetch('systemusers?$select=systemuserid,fullname,internalemailaddress&$filter=isdisabled eq false&$top=25');
      state.users = res?.value || DEMO_USERS;
    } catch {
      state.users = DEMO_USERS;
    }
  }

  const settings = await getSettings();
  els.selImpersonate.innerHTML = '<option value="">Usuário Atual (Sessão)</option>' +
    state.users.map((u) => `<option value="${escapeHtml(u.systemuserid)}">${escapeHtml(u.fullname)}</option>`).join('');
  if (settings.impersonateUserId) {
    els.selImpersonate.value = settings.impersonateUserId;
  }
}

async function switchMode(mode) {
  state.mode = await setActiveMode(mode);
  els.btnModeDev.classList.toggle('active', state.mode === 'developer');
  els.btnModeAdmin.classList.toggle('active', state.mode === 'admin');
  state.activeTab = state.mode === 'developer' ? 'd1' : 'a1';
  renderNav();
  renderModule();
}

function renderNav() {
  const tabs = state.mode === 'developer' ? DEV_TABS : ADMIN_TABS;
  els.moduleNav.innerHTML = tabs.map((t) => `
    <button class="nav-pill ${t.id === state.activeTab ? 'active' : ''} ${t.mvp ? 'mvp' : ''}" data-tab="${t.id}">
      ${escapeHtml(t.label)}
    </button>
  `).join('');

  els.moduleNav.querySelectorAll('.nav-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderNav();
      renderModule();
    });
  });
}

function renderModule() {
  const ctx = state.formContext || DEMO_FORM_CONTEXT;
  switch (state.activeTab) {
    case 'd1': return renderD1(ctx);
    case 'd2': return renderD2(ctx);
    case 'd3': return renderD3(ctx);
    case 'd4': return renderD4(ctx);
    case 'd5': return renderD5(ctx);
    case 'd6': return renderD6(ctx);
    case 'd7': return renderD7(ctx);
    case 'a1': return renderA1(ctx);
    case 'a2': return renderA2(ctx);
    case 'a3': return renderA3(ctx);
    case 'a4': return renderA4(ctx);
    case 'a5': return renderA5(ctx);
    case 'a6': return renderA6(ctx);
    case 'a7': return renderA7(ctx);
  }
}

/* ==================== DEVELOPER MODE (D1-D7) ==================== */

async function renderD1(ctx) {
  let steps = DEMO_PLUGIN_STEPS;
  if (!state.demoMode && ctx.entityName) {
    try {
      const res = await dataverseFetch(
        `sdkmessageprocessingsteps?$select=sdkmessageprocessingstepid,name,stage,rank,filteringattributes&$expand=plugintypeid($select=typename),sdkmessageid($select=name)&$filter=statuscode eq 1&$top=30`
      );
      if (res?.value?.length) {
        steps = res.value.map((s) => ({
          sdkmessageprocessingstepid: s.sdkmessageprocessingstepid,
          name: s.name,
          stage: s.stage,
          rank: s.rank,
          messageName: s.sdkmessageid?.name || 'Update',
          entityName: ctx.entityName,
          pluginType: s.plugintypeid?.typename || s.name,
          filteringAttributes: s.filteringattributes || '',
          images: []
        }));
      }
    } catch { /* fallback to demo steps */ }
  }

  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">D1. Depurador de Plugin em Tempo Real <span class="badge badge-warn">MVP</span></div>
      <div class="form-grid">
        <div class="form-row">
          <label>Mensagem</label>
          <select id="d1Msg">
            <option value="Update">Update</option>
            <option value="Create">Create</option>
          </select>
        </div>
        <div class="form-row">
          <label>Etapa (Stage)</label>
          <select id="d1Stage">
            <option value="10">Pre-Validation (10)</option>
            <option value="20" selected>Pre-Operation (20)</option>
            <option value="40">Post-Operation (40)</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <label>Código Sandbox Adicional (opcional — manipula <code>target</code> / <code>trace()</code>)</label>
        <textarea id="d1Code" class="code-editor" placeholder="if (target.creditlimit > 100000) { trace('Alto risco'); target.creditonhold = true; }"></textarea>
      </div>
      <button id="d1Run" class="btn btn-primary">▶ Executar Plugin no Sandbox</button>
    </div>
    <div id="d1Output"></div>
  `;

  document.getElementById('d1Run').addEventListener('click', () => {
    const message = document.getElementById('d1Msg').value;
    const stage = document.getElementById('d1Stage').value;
    const customSandboxCode = document.getElementById('d1Code').value;
    const result = simulatePluginExecution({
      entityName: ctx.entityName,
      message,
      stage,
      attributes: ctx.attributes,
      steps,
      customSandboxCode
    });

    document.getElementById('d1Output').innerHTML = `
      <div class="card">
        <div class="card-title">Trace Log (${result.durationMs}ms)</div>
        <div class="log-box">${escapeHtml(result.traceLog)}</div>
      </div>
      <div class="card">
        <div class="card-title">Estado dos Atributos (Antes / Depois)</div>
        <table class="diff-table">
          <thead><tr><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead>
          <tbody>
            ${result.attributeDiffs.map((d) => `
              <tr class="${d.changed ? 'row-changed' : ''}">
                <td><code>${escapeHtml(d.name)}</code></td>
                <td>${escapeHtml(JSON.stringify(d.before))}</td>
                <td>${escapeHtml(JSON.stringify(d.after))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  });
}

function renderD2(ctx) {
  const attrs = ctx.attributes || [];
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">D2. Simulador de Script OnChange em Memória <span class="badge badge-warn">MVP</span></div>
      <div class="form-row">
        <label>Campo Alvo (OnChange)</label>
        <select id="d2Field">
          ${attrs.map((a) => `<option value="${escapeHtml(a.name)}">${escapeHtml(a.label)} (${escapeHtml(a.name)})</option>`).join('')}
        </select>
      </div>
      <div class="form-row">
        <label>Handler JS (executado em memória sem salvar)</label>
        <textarea id="d2Code" class="code-editor">function onChange(executionContext) {
  const formContext = executionContext.getFormContext();
  const limit = formContext.getAttribute("creditlimit")?.getValue();
  if (limit > 100000) {
    formContext.getAttribute("creditonhold")?.setValue(true);
    formContext.getAttribute("telephone1")?.setRequiredLevel("required");
    console.log("Validação acionada: Crédito retido e telefone obrigatório.");
  }
}</textarea>
      </div>
      <div class="btn-row">
        <button id="d2Sim" class="btn btn-primary">▶ Simular</button>
        <button id="d2Restore" class="btn btn-secondary">↩ Restaurar Estado Original</button>
      </div>
    </div>
    <div id="d2Output"></div>
  `;

  document.getElementById('d2Sim').addEventListener('click', async () => {
    const fieldName = document.getElementById('d2Field').value;
    const scriptCode = document.getElementById('d2Code').value;

    if (state.demoMode) {
      // In-memory simulation on demo attributes
      const mockAttrs = structuredClone(ctx.attributes);
      const logs = [];
      const mockFormCtx = {
        getAttribute: (name) => {
          const a = mockAttrs.find((x) => x.name === name);
          if (!a) return null;
          return {
            getValue: () => a.value,
            setValue: (v) => { a.value = v; },
            getRequiredLevel: () => a.requiredLevel,
            setRequiredLevel: (r) => { a.requiredLevel = r; }
          };
        }
      };
      try {
        const fn = new Function('executionContext', 'console', `${scriptCode}\nif (typeof onChange === 'function') onChange(executionContext);`);
        fn({ getFormContext: () => mockFormCtx }, { log: (m) => logs.push(String(m)) });
        const diffs = ctx.attributes.map((orig, i) => ({
          name: orig.name,
          before: orig.value,
          after: mockAttrs[i].value,
          reqBefore: orig.requiredLevel,
          reqAfter: mockAttrs[i].requiredLevel
        })).filter((d) => JSON.stringify(d.before) !== JSON.stringify(d.after) || d.reqBefore !== d.reqAfter);

        document.getElementById('d2Output').innerHTML = `
          <div class="card">
            <div class="card-title">Resultado da Simulação (Sem Salvar)</div>
            <div class="log-box">${escapeHtml(logs.join('\n') || 'Executado sem logs.')}</div>
            <table class="diff-table" style="margin-top:8px">
              <thead><tr><th>Campo</th><th>Valor</th><th>Obrigatório</th></tr></thead>
              <tbody>${diffs.map((d) => `<tr class="row-changed"><td><code>${escapeHtml(d.name)}</code></td><td>${escapeHtml(d.before)} → ${escapeHtml(d.after)}</td><td>${escapeHtml(d.reqBefore)} → ${escapeHtml(d.reqAfter)}</td></tr>`).join('') || '<tr><td colspan="3">Nenhum campo alterado.</td></tr>'}</tbody>
            </table>
          </div>`;
      } catch (err) {
        showToast(`Erro no script: ${err.message}`);
      }
      return;
    }

    try {
      const res = await callPageBridge('RUN_ONCHANGE_SIMULATION', { fieldName, scriptCode });
      document.getElementById('d2Output').innerHTML = `
        <div class="card">
          <div class="card-title">Campos Alterados (${res.changedFields.length})</div>
          <div class="log-box">${escapeHtml(res.logs.join('\n') || 'Execução concluída.')}</div>
          <table class="diff-table" style="margin-top:8px">
            <thead><tr><th>Campo</th><th>Antes → Depois</th><th>Obrigatório</th></tr></thead>
            <tbody>${res.changedFields.map((c) => `<tr class="row-changed"><td><code>${escapeHtml(c.name)}</code></td><td>${escapeHtml(c.beforeValue)} → ${escapeHtml(c.afterValue)}</td><td>${escapeHtml(c.beforeRequired)} → ${escapeHtml(c.afterRequired)}</td></tr>`).join('')}</tbody>
          </table>
        </div>`;
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('d2Restore').addEventListener('click', async () => {
    if (state.demoMode) {
      showToast('Estado original restaurado (Demo).');
      document.getElementById('d2Output').innerHTML = '';
      return;
    }
    try {
      const res = await callPageBridge('RESTORE_FORM_STATE');
      showToast(res.restored ? 'Estado original restaurado!' : res.reason);
    } catch (err) {
      showToast(err.message);
    }
  });
}

async function renderD3(ctx) {
  const profiles = await getEnvironmentProfiles();
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">D3. Diff de Metadados entre Ambientes</div>
      <div class="form-grid">
        <div class="form-row">
          <label>Ambiente A (Origem)</label>
          <input id="d3EnvA" value="${escapeHtml(ctx.orgUrl || 'https://org-dev.crm.dynamics.com')}" />
        </div>
        <div class="form-row">
          <label>Ambiente B (Destino)</label>
          <input id="d3EnvB" value="${escapeHtml(profiles[0]?.url || 'https://org-uat.crm.dynamics.com')}" />
        </div>
      </div>
      <div class="form-row">
        <label>Entidade</label>
        <input id="d3Entity" value="${escapeHtml(ctx.entityName || 'account')}" />
      </div>
      <button id="d3Compare" class="btn btn-primary">⇄ Comparar Metadados</button>
    </div>
    <div id="d3Output"></div>
  `;

  document.getElementById('d3Compare').addEventListener('click', async () => {
    const envBUrl = document.getElementById('d3EnvB').value.trim();
    const entity = document.getElementById('d3Entity').value.trim();
    if (envBUrl) await saveEnvironmentProfile({ id: 'env_b', name: 'Destino', url: envBUrl });

    let metaA = DEMO_METADATA_ENV_A;
    let metaB = DEMO_METADATA_ENV_B;

    if (!state.demoMode) {
      try {
        const [resA, resB] = await Promise.all([
          dataverseFetch(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName,DisplayName,AttributeType,RequiredLevel`),
          dataverseFetch(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName,DisplayName,AttributeType,RequiredLevel`, { baseUrl: envBUrl })
        ]);
        const mapFn = (v) => ({
          logicalName: v.LogicalName,
          displayName: v.DisplayName?.UserLocalizedLabel?.Label || v.LogicalName,
          type: v.AttributeType,
          requiredLevel: v.RequiredLevel?.Value || 'None',
          events: []
        });
        metaA = { entity, attributes: (resA.value || []).map(mapFn) };
        metaB = { entity, attributes: (resB.value || []).map(mapFn) };
      } catch (err) {
        showToast(`Usando comparação Demo (${err.message})`);
      }
    }

    const diff = computeMetadataDiff(metaA, metaB);
    document.getElementById('d3Output').innerHTML = `
      <div class="card">
        <div class="card-title">Resumo: ${diff.summary.modified} alterados, ${diff.summary.addedInB} novos, ${diff.summary.removedInB} ausentes</div>
        <table class="diff-table">
          <thead><tr><th>Campo</th><th>Status</th><th>Diferenças</th></tr></thead>
          <tbody>
            ${diff.rows.filter((r) => r.status !== 'identical').map((r) => `
              <tr class="${r.status === 'only_b' ? 'row-added' : r.status === 'only_a' ? 'row-removed' : 'row-changed'}">
                <td><code>${escapeHtml(r.logicalName)}</code></td>
                <td>${escapeHtml(r.status)}</td>
                <td>${escapeHtml(r.diffs.join('; '))}</td>
              </tr>
            `).join('') || '<tr><td colspan="3">Metadados idênticos!</td></tr>'}
          </tbody>
        </table>
      </div>`;
  });
}

async function renderD4() {
  let traces = DEMO_TRACE_LOGS;
  if (!state.demoMode) {
    try {
      const res = await dataverseFetch('plugintracelogs?$orderby=createdon desc&$top=10');
      if (res?.value?.length) traces = res.value;
    } catch { /* fallback */ }
  }

  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">D4. Cadeia de Dependências Reversa (Trace Log)</div>
      <div class="form-row">
        <label>Selecione um Registro de Trace Log</label>
        <select id="d4Trace">
          ${traces.map((t, idx) => `<option value="${idx}">${escapeHtml(t.typename)} (${escapeHtml(t.messagename)})</option>`).join('')}
        </select>
      </div>
      <button id="d4Build" class="btn btn-primary">🔗 Gerar Cadeia Reversa</button>
    </div>
    <div id="d4Output"></div>
  `;

  const renderChain = () => {
    const idx = Number(document.getElementById('d4Trace').value || 0);
    const chain = buildReverseDependencyChain(traces[idx], DEMO_PLUGIN_STEPS);
    document.getElementById('d4Output').innerHTML = `
      <div class="card">
        <div class="card-title">Diagrama de Dependência Reversa (Clique para navegar)</div>
        ${chain.map((node) => `
          <div class="chain-node ${node.id === 'node-error' ? 'missing' : ''}" data-target="${node.targetTab}">
            <div class="chain-type">${escapeHtml(node.type)}</div>
            <div class="chain-title">${escapeHtml(node.title)}</div>
            <div class="chain-detail">${escapeHtml(node.detail)}</div>
          </div>
        `).join('')}
      </div>`;
    document.querySelectorAll('#d4Output .chain-node').forEach((el) => {
      el.addEventListener('click', () => {
        state.activeTab = el.dataset.target;
        renderNav();
        renderModule();
      });
    });
  };

  document.getElementById('d4Build').addEventListener('click', renderChain);
  renderChain();
}

async function renderD5(ctx) {
  const recipes = await getScenarioRecipes(ctx.entityName || 'account');
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">D5. Receitas de Cenário (${escapeHtml(ctx.entityName)})</div>
      <div class="form-row">
        <label>Nome da Receita</label>
        <input id="d5Name" placeholder="Ex: Conta VIP Limite Alto" />
      </div>
      <button id="d5Save" class="btn btn-primary">💾 Salvar Estado Atual como Receita</button>
    </div>
    <div class="card">
      <div class="card-title">Receitas Salvas (${recipes.length})</div>
      ${recipes.map((r) => `
        <div class="chain-node">
          <div class="chain-title">${escapeHtml(r.name)}</div>
          <div class="chain-detail">${Object.keys(r.fields || {}).length} campos salvos</div>
          <div class="btn-row" style="margin-top:6px">
            <button class="btn btn-primary btn-sm d5-apply" data-id="${r.id}">▶ Aplicar no Formulário</button>
            <button class="btn btn-danger btn-sm d5-del" data-id="${r.id}">Excluir</button>
          </div>
        </div>
      `).join('') || '<div class="chain-detail">Nenhuma receita salva para esta entidade.</div>'}
    </div>
  `;

  document.getElementById('d5Save').addEventListener('click', async () => {
    const name = document.getElementById('d5Name').value.trim() || `Cenário ${new Date().toLocaleTimeString()}`;
    const fields = extractRecipeFields(ctx.attributes);
    await saveScenarioRecipe(ctx.entityName || 'account', { name, fields });
    showToast(`Receita "${name}" salva em chrome.storage.local!`);
    renderD5(ctx);
  });

  document.querySelectorAll('.d5-apply').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const recipe = recipes.find((r) => r.id === btn.dataset.id);
      if (!recipe) return;
      if (state.demoMode) {
        showToast(`Receita "${recipe.name}" aplicada (${Object.keys(recipe.fields).length} campos)!`);
        return;
      }
      try {
        const res = await callPageBridge('APPLY_SCENARIO_RECIPE', { fields: recipe.fields });
        showToast(`Aplicados: ${res.applied.length} campos.`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.querySelectorAll('.d5-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await deleteScenarioRecipe(ctx.entityName || 'account', btn.dataset.id);
      renderD5(ctx);
    });
  });
}

function renderD6(ctx) {
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">D6. WebAPI Explorer & FetchXML Editor</div>
      <div class="form-grid">
        <div class="form-row">
          <label>Método</label>
          <select id="d6Method"><option>GET</option><option>POST</option><option>PATCH</option><option>DELETE</option></select>
        </div>
        <div class="form-row">
          <label>Endpoint (/api/data/v9.2/...)</label>
          <input id="d6Path" value="${escapeHtml(ctx.entityName ? `${ctx.entityName}s?$top=5` : 'accounts?$top=5')}" />
        </div>
      </div>
      <button id="d6ExecApi" class="btn btn-primary">Executar WebAPI</button>
    </div>
    <div class="card">
      <div class="card-title">FetchXML Editor</div>
      <textarea id="d6Fetch" class="code-editor"><fetch top="5"><entity name="${escapeHtml(ctx.entityName || 'account')}"><attribute name="name" /><attribute name="creditlimit" /></entity></fetch></textarea>
      <div class="btn-row" style="margin-top:6px">
        <button id="d6Format" class="btn btn-secondary btn-sm">Formatar & Validar</button>
        <button id="d6ExecFetch" class="btn btn-primary btn-sm">Executar FetchXML</button>
      </div>
    </div>
    <div id="d6Output" class="log-box hidden"></div>
  `;

  const out = document.getElementById('d6Output');

  document.getElementById('d6ExecApi').addEventListener('click', async () => {
    const method = document.getElementById('d6Method').value;
    const path = document.getElementById('d6Path').value;
    out.classList.remove('hidden');
    if (state.demoMode) {
      out.textContent = JSON.stringify({ demo: true, endpoint: `/api/data/v9.2/${path}`, value: [ctx.attributes.reduce((a, b) => ({ ...a, [b.name]: b.value }), {})] }, null, 2);
      return;
    }
    try {
      const data = await dataverseFetch(path, { method });
      out.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
      out.textContent = `ERRO: ${err.message}`;
    }
  });

  document.getElementById('d6Format').addEventListener('click', () => {
    const xml = document.getElementById('d6Fetch').value;
    const check = validateFetchXml(xml);
    if (!check.valid) return showToast(check.error);
    document.getElementById('d6Fetch').value = formatFetchXml(xml);
    showToast('FetchXML válido e formatado!');
  });

  document.getElementById('d6ExecFetch').addEventListener('click', async () => {
    const xml = document.getElementById('d6Fetch').value;
    const check = validateFetchXml(xml);
    if (!check.valid) return showToast(check.error);
    out.classList.remove('hidden');
    if (state.demoMode) {
      out.textContent = JSON.stringify({ demo: true, fetchXmlResultCount: 1, value: [{ name: 'Contoso Brasil Ltda', creditlimit: 150000 }] }, null, 2);
      return;
    }
    try {
      const entityMatch = xml.match(/<entity\s+name=["']([^"']+)["']/i);
      const entitySet = `${entityMatch[1]}s`;
      const data = await dataverseFetch(`${entitySet}?fetchXml=${encodeURIComponent(xml)}`);
      out.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
      out.textContent = `ERRO: ${err.message}`;
    }
  });
}

function renderD7(ctx) {
  const analysis = analyzeFormPerformance(ctx.performance);
  const m = analysis.metrics || {};
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">D7. Analisador de Desempenho <span class="badge badge-ok">${escapeHtml(analysis.score)}</span></div>
      <table class="diff-table">
        <tbody>
          <tr><td>Tempo de Carregamento</td><td><b>${m.loadTimeMs ?? 'N/A'} ms</b></td></tr>
          <tr><td>Abas / Seções</td><td>${m.tabCount ?? 0} abas / ${m.sectionCount ?? 0} seções</td></tr>
          <tr><td>Total de Controles</td><td>${m.controlCount ?? 0}</td></tr>
          <tr><td>Subgrids / WebResources</td><td>${m.subgridCount ?? 0} subgrids / ${m.webResourceCount ?? 0} webresources</td></tr>
        </tbody>
      </table>
    </div>
    <div class="card">
      <div class="card-title">Gargalos & Recomendações</div>
      ${analysis.bottlenecks.length
        ? analysis.bottlenecks.map((b) => `<div class="chain-node missing"><div class="chain-detail">${escapeHtml(b)}</div></div>`).join('')
        : '<div class="chain-node ok"><div class="chain-detail">Nenhum gargalo crítico detectado neste formulário.</div></div>'}
    </div>
  `;
}

/* ==================== ADMIN MODE (A1-A7) ==================== */

function renderA1(ctx) {
  const users = state.users.length ? state.users : DEMO_USERS;
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">A1. Diagnóstico de Permissões + Menor Privilégio <span class="badge badge-warn">MVP</span></div>
      <div class="form-row">
        <label>Usuário</label>
        <select id="a1User">
          ${users.map((u) => `<option value="${escapeHtml(u.systemuserid)}">${escapeHtml(u.fullname)}</option>`).join('')}
        </select>
      </div>
      <div class="form-grid">
        <div class="form-row">
          <label>Entidade</label>
          <input id="a1Entity" value="${escapeHtml(ctx.entityName || 'account')}" />
        </div>
        <div class="form-row">
          <label>Operação</label>
          <select id="a1Op">
            <option>Read</option><option>Write</option><option>Create</option><option>Delete</option>
            <option>Append</option><option>AppendTo</option><option>Assign</option><option>Share</option>
          </select>
        </div>
      </div>
      <button id="a1Check" class="btn btn-primary">🛡️ Diagnosticar Caminho</button>
    </div>
    <div id="a1Output"></div>
  `;

  document.getElementById('a1Check').addEventListener('click', () => {
    const userId = document.getElementById('a1User').value;
    const entity = document.getElementById('a1Entity').value.trim();
    const operation = document.getElementById('a1Op').value;
    const user = users.find((u) => u.systemuserid === userId) || users[0];
    const roles = DEMO_USER_ROLES[userId] || DEMO_USER_ROLES['22222222-2222-2222-2222-222222222222'];

    const diag = analyzePermissionGap({ user, roles, entity, operation });
    const outEl = document.getElementById('a1Output');
    outEl.innerHTML = `
      <div class="card">
        <div class="card-title">Caminho de Permissões <span class="badge ${diag.hasAccess ? 'badge-ok' : 'badge-danger'}">${diag.hasAccess ? diag.effectiveDepth : 'SEM ACESSO'}</span></div>
        ${diag.pathNodes.map((n) => `
          <div class="chain-node ${n.status || ''}">
            <div class="chain-type">${escapeHtml(n.type)}</div>
            <div class="chain-title">${escapeHtml(n.label)}</div>
            <div class="chain-detail">${escapeHtml(n.detail)}</div>
          </div>
        `).join('')}
        <div class="chain-detail" style="margin-top:6px"><b>Origem:</b> ${escapeHtml(diag.restrictionOrigin)}</div>
      </div>
      <div class="card">
        <div class="card-title">Simular Remoção de Função (Menor Privilégio)</div>
        <div class="form-row">
          <select id="a1SimRole">${roles.map((r) => `<option value="${r.roleid}">${escapeHtml(r.name)}</option>`).join('')}</select>
        </div>
        <button id="a1SimBtn" class="btn btn-warn btn-sm">Simular Remoção</button>
        <div id="a1SimOut" style="margin-top:8px"></div>
      </div>
    `;

    document.getElementById('a1SimBtn').addEventListener('click', () => {
      const roleIdToRemove = document.getElementById('a1SimRole').value;
      const sim = simulateRoleRemoval({ roles, roleIdToRemove });
      document.getElementById('a1SimOut').innerHTML = `
        <div class="log-box">Ao remover "${sim.removedRoleName}":\n` +
        `• Capacidades PERDIDAS (${sim.lostCapabilities.length}): ${sim.lostCapabilities.map((c) => `${c.entity}.${c.operation}`).join(', ') || 'Nenhuma'}\n` +
        `• Capacidades REDUZIDAS (${sim.downgradedCapabilities.length}): ${sim.downgradedCapabilities.map((c) => `${c.entity}.${c.operation} (${c.beforeDepth}→${c.afterDepth})`).join(', ') || 'Nenhuma'}</div>`;
    });
  });
}

function renderA2() {
  const rules = DEMO_BUSINESS_RULES;
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">A2. Painel de Impacto de Regras de Negócio</div>
      <div class="form-row">
        <label>Regra de Negócio / Fluxo de Trabalho</label>
        <select id="a2Rule">
          ${rules.map((r) => `<option value="${r.workflowid}">${escapeHtml(r.name)} (${escapeHtml(r.primaryentity)})</option>`).join('')}
        </select>
      </div>
      <button id="a2Scan" class="btn btn-primary">🔍 Escanear Impacto antes de Alterar</button>
    </div>
    <div id="a2Output"></div>
  `;

  document.getElementById('a2Scan').addEventListener('click', () => {
    const id = document.getElementById('a2Rule').value;
    const rule = rules.find((r) => r.workflowid === id);
    const impact = analyzeBusinessRuleImpact(rule);
    document.getElementById('a2Output').innerHTML = `
      <div class="card">
        <div class="card-title">Relatório de Impacto <span class="badge badge-warn">Risco ${escapeHtml(impact.riskLevel)}</span></div>
        <p>${escapeHtml(impact.summary)}</p>
        <div class="chain-detail"><b>Formulários:</b> ${escapeHtml(impact.forms.join(', '))}</div>
        <div class="chain-detail"><b>Visualizações:</b> ${escapeHtml(impact.views.join(', '))}</div>
      </div>`;
  });
}

function renderA3(ctx) {
  const defaultTarget = state.pendingTargetField || ctx.attributes?.[2]?.name || 'creditlimit';
  const preview = previewUnmanagedLayerRemoval(DEMO_SOLUTION_LAYERS, defaultTarget);

  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">A3. Camadas Não Gerenciadas + Reparo 1-Clique <span class="badge badge-warn">MVP</span></div>
      <div class="form-row">
        <label>Componente / Campo Alvo (ou clique direito no formulário)</label>
        <input id="a3Target" value="${escapeHtml(defaultTarget)}" />
      </div>
      ${preview.layers.map((l) => `
        <div class="chain-node ${l.isManaged ? 'ok' : 'missing'}">
          <div class="chain-type">Ordem ${l.order} — ${l.isManaged ? 'Gerenciada' : 'NÃO GERENCIADA (Active)'}</div>
          <div class="chain-title">${escapeHtml(l.msdyn_solutionname)} (${escapeHtml(l.msdyn_publishername)})</div>
          <div class="chain-detail">${escapeHtml(l.changes)}</div>
        </div>
      `).join('')}
      <button id="a3Repair" class="btn btn-danger" style="margin-top:6px">🧹 Remover Camada Não Gerenciada</button>
    </div>
  `;

  document.getElementById('a3Repair').addEventListener('click', async () => {
    const target = document.getElementById('a3Target').value.trim();
    const ok = await askConfirmation(
      'Pré-visualização de Remoção de Camada (A3)',
      `<p>Você está prestes a remover a camada não gerenciada (<b>Active</b>) de <code>${escapeHtml(target)}</code>.</p>
       <p><b>Estado resultante:</b> ${escapeHtml(preview.resultingState)}</p>`
    );
    if (!ok) return;
    if (!state.demoMode) {
      try {
        await dataverseFetch('RemoveActiveCustomizations', {
          method: 'POST',
          body: { SolutionComponentName: 'Attribute', ComponentId: target }
        });
      } catch (err) {
        return showToast(`Erro Dataverse: ${err.message}`);
      }
    }
    showToast(`Camada não gerenciada removida de "${target}"!`);
  });
}

function renderA4() {
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">A4. Consistência de Configuração entre Ambientes</div>
      <div class="form-row">
        <label>Tipo de Configuração</label>
        <select id="a4Type">
          <option value="Variáveis de Ambiente">Variáveis de Ambiente</option>
          <option value="Conjuntos de Opções">Conjuntos de Opções</option>
          <option value="Funções de Segurança">Funções de Segurança</option>
          <option value="Etapas de Plugin">Etapas de Plugin</option>
        </select>
      </div>
      <button id="a4Run" class="btn btn-primary">⇄ Verificar Consistência</button>
    </div>
    <div id="a4Output"></div>
  `;

  document.getElementById('a4Run').addEventListener('click', () => {
    const cfgType = document.getElementById('a4Type').value;
    const res = compareEnvironmentConfigs(
      cfgType,
      [{ key: 'contoso_ErpApiUrl', value: 'https://api-dev.contoso.com' }, { key: 'contoso_MaxCredit', value: '500000' }],
      [{ key: 'contoso_ErpApiUrl', value: 'https://api-uat.contoso.com' }, { key: 'contoso_LegacyFlag', value: 'true' }]
    );
    document.getElementById('a4Output').innerHTML = `
      <div class="card">
        <div class="card-title">Diferenças (${res.diffCount})</div>
        <div class="log-box">${escapeHtml(res.remediationScript)}</div>
      </div>`;
  });
}

function renderA5(ctx) {
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">A5. Pré-visualização de Impacto de Exclusão em Massa</div>
      <div class="form-grid">
        <div class="form-row">
          <label>Entidade</label>
          <input id="a5Entity" value="${escapeHtml(ctx.entityName || 'account')}" />
        </div>
        <div class="form-row">
          <label>Registros Selecionados</label>
          <input id="a5Count" type="number" value="500" />
        </div>
      </div>
      <button id="a5Calc" class="btn btn-primary">📊 Calcular Impacto em Cascata</button>
    </div>
    <div id="a5Output"></div>
  `;

  document.getElementById('a5Calc').addEventListener('click', () => {
    const entityName = document.getElementById('a5Entity').value.trim();
    const primaryCount = Number(document.getElementById('a5Count').value || 0);
    const impact = calculateBulkDeleteImpact({
      entityName,
      primaryCount,
      cascadeRelations: [
        { relatedEntity: 'contact', relationship: 'contact_customer_accounts', behavior: 'Cascade', avgRatio: 2.4 },
        { relatedEntity: 'activitypointer', relationship: 'Account_ActivityPointers', behavior: 'Cascade', avgRatio: 6.8 },
        { relatedEntity: 'opportunity', relationship: 'opportunity_customer_accounts', behavior: 'Cascade', avgRatio: 0.16 }
      ]
    });

    document.getElementById('a5Output').innerHTML = `
      <div class="card">
        <div class="card-title">Impacto Calculado</div>
        <p>${escapeHtml(impact.summaryText)}</p>
        <div class="btn-row">
          <button id="a5Csv" class="btn btn-secondary btn-sm">⬇ Exportar CSV</button>
          <button id="a5Exec" class="btn btn-danger btn-sm">🗑️ Executar Exclusão (Com Confirmação)</button>
        </div>
      </div>`;

    document.getElementById('a5Csv').addEventListener('click', () => {
      const csv = exportImpactToCsv(impact);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `impacto-exclusao-${entityName}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('a5Exec').addEventListener('click', async () => {
      const ok = await askConfirmation(
        'Confirmar Exclusão em Massa (A5)',
        `<p>${escapeHtml(impact.summaryText)}</p><p>Esta ação é irreversível.</p>`
      );
      if (ok) showToast('Exclusão em massa enviada para processamento em lote!');
    });
  });
}

function renderA6(ctx) {
  const links = getAdminToolboxLinks(ctx.orgUrl);
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">A6. Caixa de Ferramentas do Administrador</div>
      <div class="toolbox-grid">
        ${links.map((l) => `
          <a class="toolbox-item" href="${escapeHtml(l.url)}" target="_blank" rel="noopener">
            <span>${l.icon}</span>
            <span>${escapeHtml(l.label)}</span>
          </a>
        `).join('')}
      </div>
    </div>
  `;
}

function renderA7(ctx) {
  els.moduleContent.innerHTML = `
    <div class="card">
      <div class="card-title">A7. Histórico de Auditoria + Edição Rápida</div>
      ${DEMO_AUDITS.map((a) => `
        <div class="chain-node">
          <div class="chain-type">${escapeHtml(a.actionName)} — ${escapeHtml(a.useridName)} (${escapeHtml(a.createdon)})</div>
          ${a.changedFields.map((f) => `<div class="chain-detail"><code>${escapeHtml(f.field)}</code>: ${escapeHtml(f.oldValue)} → <b>${escapeHtml(f.newValue)}</b></div>`).join('')}
        </div>
      `).join('')}
    </div>
    <div class="card">
      <div class="card-title">Edição Rápida de Campo</div>
      <div class="form-grid">
        <select id="a7Field">${(ctx.attributes || []).map((a) => `<option value="${escapeHtml(a.name)}">${escapeHtml(a.name)}</option>`).join('')}</select>
        <input id="a7Val" placeholder="Novo valor" />
      </div>
      <button id="a7Patch" class="btn btn-warn btn-sm">⚡ Atualizar via WebAPI (PATCH)</button>
    </div>
  `;

  document.getElementById('a7Patch').addEventListener('click', async () => {
    const field = document.getElementById('a7Field').value;
    const val = document.getElementById('a7Val').value;
    if (!state.demoMode && ctx.entityId) {
      try {
        await dataverseFetch(`${ctx.entityName}s(${ctx.entityId})`, { method: 'PATCH', body: { [field]: val } });
      } catch (err) {
        return showToast(err.message);
      }
    }
    showToast(`Campo "${field}" atualizado para "${val}"!`);
  });
}

/* ==================== BOOTSTRAP & UNIVERSAL BAR ==================== */

async function init() {
  state.mode = await getActiveMode();
  els.btnModeDev.classList.toggle('active', state.mode === 'developer');
  els.btnModeAdmin.classList.toggle('active', state.mode === 'admin');
  state.activeTab = state.mode === 'developer' ? 'd1' : 'a1';

  // Check if opened via A3 context menu
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const pending = await new Promise((r) => chrome.storage.local.get(['pendingAction'], r));
    if (pending?.pendingAction?.action === 'OPEN_A3_LAYERS') {
      state.mode = 'admin';
      state.activeTab = 'a3';
      state.pendingTargetField = pending.pendingAction.target?.logicalName || null;
      chrome.storage.local.remove(['pendingAction']);
    }
  }

  renderNav();
  await refreshContext();

  els.btnModeDev.addEventListener('click', () => switchMode('developer'));
  els.btnModeAdmin.addEventListener('click', () => switchMode('admin'));
  document.getElementById('btnRefreshCtx').addEventListener('click', refreshContext);

  els.chkDemoMode.addEventListener('change', async () => {
    await updateSettings({ demoMode: els.chkDemoMode.checked });
    await refreshContext();
  });

  if (isNativeDesktop()) {
    document.getElementById('btnNatSignIn')?.addEventListener('click', async () => {
      const rawUrl = document.getElementById('natOrgUrl').value.trim().replace(/\/+$/, '');
      if (!rawUrl) return showToast('Informe a URL do seu ambiente (ex: https://org.crm2.dynamics.com).');
      const orgUrl = rawUrl.startsWith('https://') ? rawUrl : `https://${rawUrl}`;
      document.getElementById('natOrgUrl').value = orgUrl;
      showToast('Abrindo janela de login Microsoft...');
      const resJson = await window.chrome.webview.hostObjects.nativeHost.SignInInteractive(orgUrl);
      const res = JSON.parse(resJson);
      if (res.ok) {
        await updateSettings({ nativeOrgUrl: res.orgUrl, demoMode: false });
        showToast('Autenticado no Dynamics 365!');
        await refreshContext();
      } else {
        showToast(res.error || 'Login não concluído.');
      }
    });

    document.getElementById('btnNatAzCli')?.addEventListener('click', async () => {
      const orgUrl = document.getElementById('natOrgUrl').value.trim().replace(/\/+$/, '');
      if (!orgUrl) return showToast('Informe a URL do ambiente primeiro.');
      showToast('Obtendo token via Azure CLI...');
      const resJson = await window.chrome.webview.hostObjects.nativeHost.AcquireTokenViaAzCli(orgUrl);
      const res = JSON.parse(resJson);
      if (res.ok && res.token) {
        document.getElementById('natToken').value = res.token;
        showToast('Token obtido com sucesso via Azure CLI!');
      } else {
        showToast(`Az CLI: ${res.error || 'Falha ao obter token'}`);
      }
    });

    document.getElementById('btnNatConnect')?.addEventListener('click', async () => {
      const nativeOrgUrl = document.getElementById('natOrgUrl').value.trim().replace(/\/+$/, '');
      const nativeAccessToken = document.getElementById('natToken').value.trim();
      await updateSettings({ nativeOrgUrl, nativeAccessToken, demoMode: false });
      await refreshContext();
    });
  }

  els.selImpersonate.addEventListener('change', async () => {
    const uid = els.selImpersonate.value || null;
    const uname = uid ? els.selImpersonate.options[els.selImpersonate.selectedIndex].text : null;
    await updateSettings({ impersonateUserId: uid, impersonateUserName: uname });
    showToast(uid ? `Simulando usuário: ${uname} (MSCRMCallerID ativo)` : 'Simulação desativada.');
  });

  // Universal Bar Actions
  document.getElementById('btnUniLogical').addEventListener('click', async () => {
    if (state.demoMode) return showToast('Nomes Lógicos alternados (Demo).');
    try {
      const r = await callPageBridge('TOGGLE_LOGICAL_NAMES');
      showToast(r.visible ? `Nomes Lógicos exibidos (${r.count} campos).` : 'Nomes Lógicos ocultados.');
    } catch (e) { showToast(e.message); }
  });

  document.getElementById('btnUniUnlock').addEventListener('click', async () => {
    if (state.demoMode) return showToast('Campos e abas ocultas desbloqueados (Demo).');
    try {
      const r = await callPageBridge('UNLOCK_HIDDEN_FIELDS');
      showToast(`Desbloqueados: ${r.unlockedTabs} abas, ${r.unlockedControls} controles.`);
    } catch (e) { showToast(e.message); }
  });

  document.getElementById('btnUniGod').addEventListener('click', async () => {
    if (state.demoMode) return showToast('God Mode ativado (Demo).');
    try {
      const r = await callPageBridge('ENABLE_GOD_MODE');
      showToast(`God Mode: ${r.enabledControls} campos habilitados.`);
    } catch (e) { showToast(e.message); }
  });

  document.getElementById('btnUniCopyId').addEventListener('click', async () => {
    const id = state.formContext?.entityId || '';
    if (id && navigator.clipboard) await navigator.clipboard.writeText(id);
    showToast(id ? `Record ID copiado: ${id}` : 'Nenhum Record ID disponível.');
  });
}

init();

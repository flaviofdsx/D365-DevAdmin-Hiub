/**
 * Page Bridge (MAIN world)
 * Direct access to window.Xrm for Dynamics 365 / Power Apps Model-Driven Apps.
 * Handles:
 * - Form context extraction (D1, D2, D5, D7, A3, A7)
 * - In-memory OnChange simulation & 1-click rollback (D2)
 * - Scenario recipe injection (D5)
 * - Universal tools: Logical Names, Unlock Hidden Fields, God Mode, Copy Record ID
 */

(() => {
  const BRIDGE_SOURCE_EXT = 'D365_DEVADMIN_EXT';
  const BRIDGE_SOURCE_PAGE = 'D365_DEVADMIN_PAGE';
  const BADGE_CLASS = 'd365-devadmin-logical-badge';

  let logicalNamesVisible = false;
  let formSnapshot = null;

  function getXrm() {
    if (typeof window.Xrm !== 'undefined') return window.Xrm;
    try {
      if (window.parent && window.parent !== window && window.parent.Xrm) {
        return window.parent.Xrm;
      }
    } catch {
      // Cross-origin frame
    }
    return null;
  }

  function getFormContext() {
    const xrm = getXrm();
    if (!xrm || !xrm.Page || !xrm.Page.data || !xrm.Page.data.entity) return null;
    return xrm.Page;
  }

  function cleanGuid(id) {
    return (id || '').replace(/[{}]/g, '').toLowerCase();
  }

  function extractFormSnapshot() {
    const xrm = getXrm();
    if (!xrm) {
      return {
        connected: false,
        url: window.location.href,
        origin: window.location.origin
      };
    }

    const globalCtx = xrm.Utility?.getGlobalContext ? xrm.Utility.getGlobalContext() : null;
    const userSettings = globalCtx?.userSettings || {};
    const orgUrl = globalCtx?.getClientUrl ? globalCtx.getClientUrl() : window.location.origin;

    const formCtx = getFormContext();
    if (!formCtx) {
      return {
        connected: true,
        hasForm: false,
        origin: window.location.origin,
        orgUrl,
        userId: cleanGuid(userSettings.userId),
        userName: userSettings.userName || 'Usuário Atual'
      };
    }

    const entity = formCtx.data.entity;
    const entityName = entity.getEntityName();
    const entityId = cleanGuid(entity.getId());
    const formItem = formCtx.ui?.formSelector?.getCurrentItem ? formCtx.ui.formSelector.getCurrentItem() : null;
    const formId = formItem ? cleanGuid(formItem.getId()) : null;
    const formLabel = formItem ? formItem.getLabel() : 'Formulário Principal';
    const formType = formCtx.ui?.getFormType ? formCtx.ui.getFormType() : 2;

    const attributes = [];
    entity.attributes.forEach((attr) => {
      const name = attr.getName();
      const controls = attr.controls ? attr.controls.get() : [];
      const primaryCtrl = controls[0] || null;
      let val = attr.getValue();
      if (Array.isArray(val) && val[0] && val[0].id) {
        val = { lookup: true, id: cleanGuid(val[0].id), name: val[0].name, entityType: val[0].entityType };
      }
      attributes.push({
        name,
        type: attr.getAttributeType ? attr.getAttributeType() : 'unknown',
        value: val,
        requiredLevel: attr.getRequiredLevel ? attr.getRequiredLevel() : 'none',
        isDirty: attr.getIsDirty ? attr.getIsDirty() : false,
        label: primaryCtrl?.getLabel ? primaryCtrl.getLabel() : name,
        isDisabled: primaryCtrl?.getDisabled ? primaryCtrl.getDisabled() : false,
        isVisible: primaryCtrl?.getVisible ? primaryCtrl.getVisible() : true
      });
    });

    const tabs = [];
    let sectionCount = 0;
    let controlCount = 0;
    let subgridCount = 0;
    let webResourceCount = 0;

    formCtx.ui?.tabs?.forEach((tab) => {
      const tName = tab.getName();
      const tSections = tab.sections ? tab.sections.get() : [];
      sectionCount += tSections.length;
      tabs.push({
        name: tName,
        label: tab.getLabel ? tab.getLabel() : tName,
        visible: tab.getVisible ? tab.getVisible() : true,
        sections: tSections.length
      });
    });

    formCtx.ui?.controls?.forEach((ctrl) => {
      controlCount++;
      const cType = ctrl.getControlType ? ctrl.getControlType() : '';
      if (cType === 'subgrid') subgridCount++;
      if (cType === 'webresource' || cType === 'iframe') webResourceCount++;
    });

    const perf = performance.getEntriesByType('navigation')[0];
    const loadTimeMs = perf ? Math.round(perf.loadEventEnd - perf.startTime) : null;

    return {
      connected: true,
      hasForm: true,
      origin: window.location.origin,
      orgUrl,
      userId: cleanGuid(userSettings.userId),
      userName: userSettings.userName || 'Usuário Atual',
      entityName,
      entityId,
      formId,
      formLabel,
      formType,
      attributes,
      performance: {
        loadTimeMs,
        tabCount: tabs.length,
        sectionCount,
        controlCount,
        subgridCount,
        webResourceCount,
        tabs
      }
    };
  }

  function captureOriginalState(formCtx) {
    const state = { attributes: {}, controls: {} };
    formCtx.data.entity.attributes.forEach((attr) => {
      state.attributes[attr.getName()] = {
        value: attr.getValue(),
        requiredLevel: attr.getRequiredLevel ? attr.getRequiredLevel() : 'none'
      };
    });
    formCtx.ui.controls.forEach((ctrl) => {
      state.controls[ctrl.getName()] = {
        disabled: ctrl.getDisabled ? ctrl.getDisabled() : false,
        visible: ctrl.getVisible ? ctrl.getVisible() : true
      };
    });
    return state;
  }

  function simulateOnChange({ fieldName, scriptCode }) {
    const formCtx = getFormContext();
    if (!formCtx) {
      throw new Error('Nenhum formulário Dynamics 365 ativo encontrado nesta aba.');
    }

    if (!formSnapshot) {
      formSnapshot = captureOriginalState(formCtx);
    }

    const beforeValues = {};
    formCtx.data.entity.attributes.forEach((attr) => {
      beforeValues[attr.getName()] = {
        value: attr.getValue(),
        requiredLevel: attr.getRequiredLevel ? attr.getRequiredLevel() : 'none'
      };
    });

    const logs = [];
    const notifications = [];

    // Wrap console.log inside simulation
    const simConsole = {
      log: (...args) => logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
      warn: (...args) => logs.push('[WARN] ' + args.join(' ')),
      error: (...args) => logs.push('[ERR] ' + args.join(' '))
    };

    const eventSource = fieldName ? formCtx.getAttribute(fieldName) : null;
    const executionContext = {
      getFormContext: () => formCtx,
      getEventSource: () => eventSource,
      getDepth: () => 1,
      getSharedVariable: () => undefined,
      setSharedVariable: () => {}
    };

    // Execute user script in memory without saving form
    const fn = new Function('executionContext', 'formContext', 'Xrm', 'console', `
      "use strict";
      ${scriptCode}
      if (typeof onChange === 'function') { onChange(executionContext); }
      else if (typeof main === 'function') { main(executionContext); }
    `);
    fn(executionContext, formCtx, getXrm(), simConsole);

    const changedFields = [];
    formCtx.data.entity.attributes.forEach((attr) => {
      const name = attr.getName();
      const prev = beforeValues[name];
      const nextVal = attr.getValue();
      const nextReq = attr.getRequiredLevel ? attr.getRequiredLevel() : 'none';
      if (JSON.stringify(prev?.value) !== JSON.stringify(nextVal) || prev?.requiredLevel !== nextReq) {
        changedFields.push({
          name,
          beforeValue: prev?.value ?? null,
          afterValue: nextVal ?? null,
          beforeRequired: prev?.requiredLevel,
          afterRequired: nextReq
        });
      }
    });

    return {
      executed: true,
      changedFields,
      notifications,
      logs,
      hasSnapshot: true
    };
  }

  function restoreOriginalState() {
    const formCtx = getFormContext();
    if (!formCtx || !formSnapshot) {
      return { restored: false, reason: 'Nenhum snapshot original salvo.' };
    }

    for (const [name, data] of Object.entries(formSnapshot.attributes)) {
      const attr = formCtx.getAttribute(name);
      if (attr) {
        try {
          attr.setValue(data.value);
          if (attr.setRequiredLevel) attr.setRequiredLevel(data.requiredLevel);
        } catch {
          // Ignore read-only system attributes
        }
      }
    }
    for (const [name, data] of Object.entries(formSnapshot.controls)) {
      const ctrl = formCtx.getControl(name);
      if (ctrl) {
        try {
          if (ctrl.setDisabled) ctrl.setDisabled(data.disabled);
          if (ctrl.setVisible) ctrl.setVisible(data.visible);
          if (ctrl.clearNotification) ctrl.clearNotification();
        } catch {
          // Ignore non-standard controls
        }
      }
    }
    formSnapshot = null;
    return { restored: true };
  }

  function applyScenarioRecipe({ fields }) {
    const formCtx = getFormContext();
    if (!formCtx) throw new Error('Nenhum formulário ativo.');

    const applied = [];
    const skipped = [];

    for (const [name, rawVal] of Object.entries(fields || {})) {
      const attr = formCtx.getAttribute(name);
      if (!attr) {
        skipped.push(name);
        continue;
      }
      try {
        let val = rawVal;
        if (rawVal && typeof rawVal === 'object' && rawVal.lookup) {
          val = [{ id: rawVal.id, name: rawVal.name, entityType: rawVal.entityType }];
        }
        attr.setValue(val);
        if (attr.fireOnChange) attr.fireOnChange();
        applied.push(name);
      } catch {
        skipped.push(name);
      }
    }
    return { applied, skipped };
  }

  function toggleLogicalNames() {
    logicalNamesVisible = !logicalNamesVisible;
    document.querySelectorAll(`.${BADGE_CLASS}`).forEach((el) => el.remove());

    if (!logicalNamesVisible) {
      return { visible: false };
    }

    const targets = document.querySelectorAll('[data-control-name], [data-id$=".fieldControl-text-box-text"], [data-lp-id]');
    const seen = new Set();

    targets.forEach((el) => {
      const name = el.getAttribute('data-control-name') || el.getAttribute('data-id')?.split('.')[0];
      if (!name || seen.has(name)) return;
      seen.add(name);

      const badge = document.createElement('span');
      badge.className = BADGE_CLASS;
      badge.textContent = name;
      badge.title = 'Clique para copiar nome lógico';
      Object.assign(badge.style, {
        display: 'inline-block',
        marginLeft: '6px',
        padding: '1px 6px',
        fontSize: '10px',
        fontFamily: 'monospace',
        background: '#0f172a',
        color: '#38bdf8',
        border: '1px solid #38bdf8',
        borderRadius: '4px',
        cursor: 'pointer',
        zIndex: '9999'
      });
      badge.addEventListener('click', (e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(name);
        badge.textContent = `${name} ✓`;
        setTimeout(() => { badge.textContent = name; }, 1200);
      });
      el.prepend(badge);
    });

    return { visible: true, count: seen.size };
  }

  function unlockHiddenFields() {
    const formCtx = getFormContext();
    if (!formCtx) throw new Error('Nenhum formulário ativo.');
    let unlockedTabs = 0;
    let unlockedControls = 0;

    formCtx.ui.tabs.forEach((tab) => {
      if (tab.getVisible && !tab.getVisible()) {
        tab.setVisible(true);
        unlockedTabs++;
      }
      tab.sections?.forEach((sec) => {
        if (sec.getVisible && !sec.getVisible()) sec.setVisible(true);
      });
    });

    formCtx.ui.controls.forEach((ctrl) => {
      if (ctrl.getVisible && !ctrl.getVisible()) {
        ctrl.setVisible(true);
        unlockedControls++;
      }
    });

    return { unlockedTabs, unlockedControls };
  }

  function enableGodMode() {
    const formCtx = getFormContext();
    if (!formCtx) throw new Error('Nenhum formulário ativo.');
    const hidden = unlockHiddenFields();
    let enabledControls = 0;

    formCtx.ui.controls.forEach((ctrl) => {
      try {
        if (ctrl.getDisabled && ctrl.getDisabled()) {
          ctrl.setDisabled(false);
          enabledControls++;
        }
      } catch {
        // Ignore
      }
    });

    formCtx.data.entity.attributes.forEach((attr) => {
      try {
        if (attr.getRequiredLevel && attr.getRequiredLevel() === 'required') {
          attr.setRequiredLevel('recommended');
        }
      } catch {
        // Ignore
      }
    });

    return { ...hidden, enabledControls };
  }

  function copyRecordId() {
    const formCtx = getFormContext();
    const id = formCtx ? cleanGuid(formCtx.data.entity.getId()) : '';
    if (id && navigator.clipboard) {
      navigator.clipboard.writeText(id).catch(() => {});
    }
    return { recordId: id };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== BRIDGE_SOURCE_EXT) return;

    const reply = (result, error = null) => {
      window.postMessage({
        source: BRIDGE_SOURCE_PAGE,
        callId: msg.callId,
        result,
        error
      }, '*');
    };

    try {
      switch (msg.action) {
        case 'GET_FORM_CONTEXT':
          reply(extractFormSnapshot());
          break;
        case 'RUN_ONCHANGE_SIMULATION':
          reply(simulateOnChange(msg.payload || {}));
          break;
        case 'RESTORE_FORM_STATE':
          reply(restoreOriginalState());
          break;
        case 'APPLY_SCENARIO_RECIPE':
          reply(applyScenarioRecipe(msg.payload || {}));
          break;
        case 'TOGGLE_LOGICAL_NAMES':
          reply(toggleLogicalNames());
          break;
        case 'UNLOCK_HIDDEN_FIELDS':
          reply(unlockHiddenFields());
          break;
        case 'ENABLE_GOD_MODE':
          reply(enableGodMode());
          break;
        case 'COPY_RECORD_ID':
          reply(copyRecordId());
          break;
        default:
          reply(null, `Ação desconhecida: ${msg.action}`);
      }
    } catch (err) {
      reply(null, err.message || String(err));
    }
  });
})();

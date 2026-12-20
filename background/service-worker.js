import { getActiveMode, setActiveMode } from '../lib/storage.js';

const MENU_IDS = {
  OPEN_HUB: 'd365-open-hub',
  INSPECT_LAYERS: 'd365-inspect-layers',
  TOGGLE_LOGICAL: 'd365-toggle-logical-names',
  COPY_ID: 'd365-copy-record-id',
  GOD_MODE: 'd365-god-mode'
};

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_IDS.OPEN_HUB,
      title: 'D365 DevAdmin Hub: Abrir Painel Lateral',
      contexts: ['page', 'editable', 'selection']
    });
    chrome.contextMenus.create({
      id: MENU_IDS.INSPECT_LAYERS,
      title: 'A3: Inspecionar Camadas de Solução deste Campo/Formulário',
      contexts: ['page', 'editable', 'selection']
    });
    chrome.contextMenus.create({
      id: MENU_IDS.TOGGLE_LOGICAL,
      title: 'Alternar Nomes Lógicos no Formulário',
      contexts: ['page', 'editable']
    });
    chrome.contextMenus.create({
      id: MENU_IDS.COPY_ID,
      title: 'Copiar Record ID',
      contexts: ['page', 'editable']
    });
    chrome.contextMenus.create({
      id: MENU_IDS.GOD_MODE,
      title: 'Ativar God Mode (Desbloquear Campos)',
      contexts: ['page', 'editable']
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
  setupContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenus();
});

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    return null;
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !tab.id) return;

  if (info.menuItemId === MENU_IDS.OPEN_HUB) {
    await chrome.sidePanel.open({ tabId: tab.id });
    return;
  }

  if (info.menuItemId === MENU_IDS.INSPECT_LAYERS) {
    const target = await sendToActiveTab({ type: 'GET_LAST_CONTEXT_TARGET' });
    await setActiveMode('admin');
    await chrome.storage.local.set({
      pendingAction: {
        action: 'OPEN_A3_LAYERS',
        target: target || null,
        timestamp: Date.now()
      }
    });
    await chrome.sidePanel.open({ tabId: tab.id });
    chrome.runtime.sendMessage({ type: 'PENDING_ACTION', action: 'OPEN_A3_LAYERS', target }).catch(() => {});
    return;
  }

  if (info.menuItemId === MENU_IDS.TOGGLE_LOGICAL) {
    await sendToActiveTab({ type: 'PAGE_BRIDGE_CALL', action: 'TOGGLE_LOGICAL_NAMES' });
    return;
  }

  if (info.menuItemId === MENU_IDS.COPY_ID) {
    await sendToActiveTab({ type: 'PAGE_BRIDGE_CALL', action: 'COPY_RECORD_ID' });
    return;
  }

  if (info.menuItemId === MENU_IDS.GOD_MODE) {
    await sendToActiveTab({ type: 'PAGE_BRIDGE_CALL', action: 'ENABLE_GOD_MODE' });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'toggle-mode') {
    const current = await getActiveMode();
    const next = await setActiveMode(current === 'developer' ? 'admin' : 'developer');
    chrome.runtime.sendMessage({ type: 'MODE_CHANGED', mode: next }).catch(() => {});
  } else if (command === 'toggle-logical-names') {
    await sendToActiveTab({ type: 'PAGE_BRIDGE_CALL', action: 'TOGGLE_LOGICAL_NAMES' });
  } else if (command === 'copy-record-id') {
    await sendToActiveTab({ type: 'PAGE_BRIDGE_CALL', action: 'COPY_RECORD_ID' });
  }
});

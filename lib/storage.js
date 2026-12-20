/**
 * Storage wrapper for D365 DevAdmin Hub using chrome.storage.local
 * with an in-memory fallback for non-extension / Node test environments.
 */

const DEFAULT_STATE = {
  activeMode: 'developer', // 'developer' | 'admin'
  scenarioRecipes: {},     // { [entityLogicalName]: Array<Recipe> }
  environmentProfiles: [], // Array<{ id, name, url, color }>
  settings: {
    demoMode: false,
    impersonateUserId: null,
    impersonateUserName: null
  }
};

const memoryStore = new Map();

function hasNativeHost() {
  return typeof window !== 'undefined' && Boolean(window.chrome?.webview?.hostObjects?.nativeHost);
}

function hasChromeStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
}

export async function getStorage(keys) {
  if (hasNativeHost()) {
    const raw = await window.chrome.webview.hostObjects.nativeHost.LoadStorage();
    const parsed = raw ? JSON.parse(raw) : {};
    const keyList = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys || DEFAULT_STATE);
    const out = {};
    for (const k of keyList) {
      out[k] = parsed[k] !== undefined ? parsed[k] : structuredClone(DEFAULT_STATE[k]);
    }
    return out;
  }
  if (hasChromeStorage()) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (result) => resolve(result || {}));
    });
  }
  const keyList = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys || DEFAULT_STATE);
  const out = {};
  for (const k of keyList) {
    out[k] = memoryStore.has(k) ? structuredClone(memoryStore.get(k)) : structuredClone(DEFAULT_STATE[k]);
  }
  return out;
}

export async function setStorage(items) {
  if (hasNativeHost()) {
    const raw = await window.chrome.webview.hostObjects.nativeHost.LoadStorage();
    const parsed = raw ? JSON.parse(raw) : {};
    Object.assign(parsed, items);
    await window.chrome.webview.hostObjects.nativeHost.SaveStorage(JSON.stringify(parsed));
    return;
  }
  if (hasChromeStorage()) {
    return new Promise((resolve) => {
      chrome.storage.local.set(items, () => resolve());
    });
  }
  for (const [k, v] of Object.entries(items)) {
    memoryStore.set(k, structuredClone(v));
  }
}

export async function getActiveMode() {
  const res = await getStorage(['activeMode']);
  return res.activeMode === 'admin' ? 'admin' : 'developer';
}

export async function setActiveMode(mode) {
  const normalized = mode === 'admin' ? 'admin' : 'developer';
  await setStorage({ activeMode: normalized });
  return normalized;
}

export async function getSettings() {
  const res = await getStorage(['settings']);
  return { ...DEFAULT_STATE.settings, ...(res.settings || {}) };
}

export async function updateSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await setStorage({ settings: next });
  return next;
}

export async function getScenarioRecipes(entityName = null) {
  const res = await getStorage(['scenarioRecipes']);
  const all = res.scenarioRecipes || {};
  if (entityName) {
    return Array.isArray(all[entityName]) ? all[entityName] : [];
  }
  return all;
}

export async function saveScenarioRecipe(entityName, recipe) {
  const all = await getScenarioRecipes();
  const list = Array.isArray(all[entityName]) ? [...all[entityName]] : [];
  const existingIdx = list.findIndex((r) => r.id === recipe.id);
  const record = {
    id: recipe.id || `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: recipe.name || 'Cenário sem nome',
    description: recipe.description || '',
    entityName,
    createdAt: recipe.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    fields: recipe.fields || {}
  };
  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    list.unshift(record);
  }
  all[entityName] = list;
  await setStorage({ scenarioRecipes: all });
  return record;
}

export async function deleteScenarioRecipe(entityName, recipeId) {
  const all = await getScenarioRecipes();
  const list = Array.isArray(all[entityName]) ? all[entityName] : [];
  all[entityName] = list.filter((r) => r.id !== recipeId);
  await setStorage({ scenarioRecipes: all });
  return all[entityName];
}

export async function getEnvironmentProfiles() {
  const res = await getStorage(['environmentProfiles']);
  return Array.isArray(res.environmentProfiles) ? res.environmentProfiles : [];
}

export async function saveEnvironmentProfile(profile) {
  const list = await getEnvironmentProfiles();
  const normalizedUrl = (profile.url || '').trim().replace(/\/+$/, '');
  const record = {
    id: profile.id || `env_${Date.now()}`,
    name: profile.name || normalizedUrl,
    url: normalizedUrl,
    color: profile.color || '#38bdf8'
  };
  const idx = list.findIndex((e) => e.id === record.id);
  if (idx >= 0) list[idx] = record;
  else list.push(record);
  await setStorage({ environmentProfiles: list });
  return list;
}

export async function deleteEnvironmentProfile(id) {
  const list = await getEnvironmentProfiles();
  const next = list.filter((e) => e.id !== id);
  await setStorage({ environmentProfiles: next });
  return next;
}

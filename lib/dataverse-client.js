/**
 * Dataverse Web API Client
 * - Routes requests through the active D365 tab (same-origin cookie session)
 * - Supports direct cross-origin fetch for secondary environments (D3, A4)
 * - Supports User Impersonation via MSCRMCallerID header
 */

import { getSettings } from './storage.js';

export async function getActiveTab() {
  if (typeof chrome === 'undefined' || !chrome.tabs) return null;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

export async function callPageBridge(action, payload = {}) {
  const tab = await getActiveTab();
  if (!tab || !tab.id) {
    throw new Error('Nenhuma aba ativa encontrada.');
  }
  const response = await chrome.tabs.sendMessage(tab.id, {
    type: 'PAGE_BRIDGE_CALL',
    action,
    payload
  });
  if (!response || !response.ok) {
    throw new Error(response?.error || 'Falha ao comunicar com o formulário Dynamics 365.');
  }
  return response.result;
}

export async function dataverseFetch(path, { method = 'GET', body = null, headers = {}, baseUrl = null } = {}) {
  const settings = await getSettings();
  const impersonateUserId = settings.impersonateUserId || null;

  if (baseUrl) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanPath = path.startsWith('/api/data/') ? path : `/api/data/v9.2/${path.replace(/^\/+/, '')}`;
    const reqHeaders = {
      'OData-MaxVersion': '4.0',
      'OData-Version': '4.0',
      'Accept': 'application/json',
      'Content-Type': 'application/json; charset=utf-8',
      'Prefer': 'odata.include-annotations="*"',
      ...headers
    };
    if (impersonateUserId) reqHeaders['MSCRMCallerID'] = impersonateUserId;

    const res = await fetch(`${cleanBase}${cleanPath}`, {
      method,
      credentials: 'include',
      headers: reqHeaders,
      body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      throw new Error(json?.error?.message || `HTTP ${res.status} (${cleanBase})`);
    }
    return json;
  }

  const tab = await getActiveTab();
  if (!tab || !tab.id) {
    throw new Error('Nenhuma aba ativa encontrada.');
  }

  const response = await chrome.tabs.sendMessage(tab.id, {
    type: 'DATAVERSE_FETCH',
    payload: { method, path, body, headers, impersonateUserId }
  });

  if (!response || !response.ok) {
    throw new Error(response?.error || 'Erro na chamada à Web API do Dataverse.');
  }
  return response.data;
}

export function isDynamicsUrl(url = '') {
  return /^https:\/\/[^/]+\.(dynamics\.com|powerapps\.com)/i.test(url);
}

/**
 * Content Script (ISOLATED world)
 * - Bridges chrome.runtime messages <-> MAIN world page-bridge.js
 * - Executes same-origin Dataverse Web API requests using the logged-in user's session cookies
 * - Tracks last right-clicked D365 field/control for A3 context menu inspection
 */

(() => {
  const BRIDGE_SOURCE_EXT = 'D365_DEVADMIN_EXT';
  const BRIDGE_SOURCE_PAGE = 'D365_DEVADMIN_PAGE';

  let lastContextTarget = null;
  const pendingCalls = new Map();
  let callCounter = 0;

  // Capture right-clicked D365 control/field from UCI DOM
  document.addEventListener('contextmenu', (ev) => {
    const el = ev.target instanceof Element ? ev.target : null;
    if (!el) return;
    const controlHost = el.closest('[data-control-name], [data-id]');
    const rawControlName = controlHost?.getAttribute('data-control-name') || '';
    const rawDataId = controlHost?.getAttribute('data-id') || '';
    const logicalName = rawControlName || rawDataId.replace(/\.fieldControl.*$/i, '');
    lastContextTarget = {
      logicalName: logicalName || null,
      tagName: el.tagName,
      text: (el.textContent || '').trim().slice(0, 80),
      url: window.location.href,
      timestamp: Date.now()
    };
  }, true);

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== BRIDGE_SOURCE_PAGE) return;

    const pending = pendingCalls.get(msg.callId);
    if (pending) {
      pendingCalls.delete(msg.callId);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(new Error(msg.error));
      } else {
        pending.resolve(msg.result);
      }
    }
  });

  function callPageBridge(action, payload = {}, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const callId = `call_${++callCounter}_${Date.now()}`;
      const timer = setTimeout(() => {
        pendingCalls.delete(callId);
        reject(new Error(`Timeout ao aguardar resposta do formulário (${action})`));
      }, timeoutMs);

      pendingCalls.set(callId, { resolve, reject, timer });
      window.postMessage({
        source: BRIDGE_SOURCE_EXT,
        callId,
        action,
        payload
      }, '*');
    });
  }

  async function executeDataverseFetch({ method = 'GET', path, body = null, headers = {}, impersonateUserId = null }) {
    const origin = window.location.origin;
    const cleanPath = path.startsWith('/api/data/') ? path : `/api/data/v9.2/${path.replace(/^\/+/, '')}`;
    const url = `${origin}${cleanPath}`;

    const reqHeaders = {
      'OData-MaxVersion': '4.0',
      'OData-Version': '4.0',
      'Accept': 'application/json',
      'Content-Type': 'application/json; charset=utf-8',
      'Prefer': 'odata.include-annotations="*"',
      ...headers
    };

    if (impersonateUserId) {
      reqHeaders['MSCRMCallerID'] = impersonateUserId;
    }

    const res = await fetch(url, {
      method,
      credentials: 'include',
      headers: reqHeaders,
      body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
    });

    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    if (!res.ok) {
      const errMsg = json?.error?.message || `HTTP ${res.status} ${res.statusText}`;
      return { ok: false, status: res.status, error: errMsg, data: json };
    }

    return { ok: true, status: res.status, data: json, raw: text };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'GET_LAST_CONTEXT_TARGET') {
      sendResponse(lastContextTarget);
      return false;
    }

    if (message.type === 'PAGE_BRIDGE_CALL') {
      callPageBridge(message.action, message.payload)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === 'DATAVERSE_FETCH') {
      executeDataverseFetch(message.payload)
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    return false;
  });
})();

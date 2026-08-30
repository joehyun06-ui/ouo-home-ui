/* OUO Home — autonomous backfill + P3 Web-session provider adapter.

   This file is deliberately injected after the canonical index.html by both the
   website service worker and the Android build. Keep provider routing state out of
   DOM labels: backend session.provider is authoritative, while this adapter only
   displays it and sends an explicit provider when creating a new Web session.
*/
(() => {
  "use strict";

  /* ── Autonomous backfill ─────────────────────────────────────────────── */
  if (
    typeof backfill === "function" &&
    typeof apiHistory === "function" &&
    typeof mergeHistoryMessages === "function"
  ) {
    backfill = async function autonomousMessageBackfill() {
      if (backfillInFlight || document.hidden || !secret) return;
      backfillInFlight = true;

      try {
        const stick = nearBottom();

        // Ask for recent authenticated history, not only rows newer than lastId.
        // This repairs autonomous rows inserted while the page stayed open and
        // also rows that were missed during a suspended WebView interval.
        const fetched = await apiHistory({
          since: 0,
          limit: HISTORY_FETCH_LIMIT,
        });
        const rows = sessionFiltered(Array.isArray(fetched) ? fetched : []);
        const unseen = rows.filter((m) => !seen.has(msgKey(m.id)));
        if (!unseen.length) return;

        const incoming = unseen.filter(
          (m) => m.from === "ai" && m.kind !== "thinking" && m.kind !== "act"
        );

        unseen.forEach((m) => freshKeys.add(msgKey(m.id)));
        mergeHistoryMessages(unseen, { stickToBottom: stick });

        if (incoming.length) {
          if (!stick) showNewMsgPill();
          try { playReceiveSound(); } catch (_) {}
        }
      } catch (error) {
        if (String(error?.message || error) !== "401") {
          console.warn("[autonomous-sync] backfill failed", error);
        }
      } finally {
        backfillInFlight = false;
      }
    };

    // Do not wait for the first 20-second timer tick after an updated shell opens.
    if (!document.hidden && secret) {
      queueMicrotask(() => backfill());
    }
  } else {
    console.warn("[autonomous-sync] chat backfill hooks unavailable");
  }

  /* ── P3 durable per-session provider UI contract ────────────────────── */
  const API_PROVIDER = "api";
  const CODEX_PROVIDER = "codex";
  const VALID_PROVIDERS = new Set([API_PROVIDER, CODEX_PROVIDER]);
  const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);

  function apiOnlyCapabilities() {
    return {
      default_provider: API_PROVIDER,
      provider_immutable: true,
      providers: {
        api: { create: true },
        codex: { create: false, text_only: true },
      },
    };
  }

  let providerCapabilities = apiOnlyCapabilities();

  function resetProviderCapabilities() {
    providerCapabilities = apiOnlyCapabilities();
  }

  function providerCanCreate(provider) {
    return !!(
      providerCapabilities &&
      providerCapabilities.providers &&
      providerCapabilities.providers[provider] &&
      providerCapabilities.providers[provider].create === true
    );
  }

  function sessionProvider(session) {
    if (!session || session.virtual) return null;
    // Compatibility with pre-P3 API rows: only an absent field defaults to API.
    // Any present unknown value is invalid and must never be inferred from title,
    // presentation pinning, current selection, or localStorage.
    if (!hasOwn(session, "provider")) return API_PROVIDER;
    return VALID_PROVIDERS.has(session.provider) ? session.provider : "invalid";
  }

  function providerLabel(provider) {
    if (provider === CODEX_PROVIDER) return "Codex";
    if (provider === API_PROVIDER) return "API";
    return "Provider 异常";
  }

  function activeSessionProvider() {
    if (!activeApiSession || activeApiSession === LEGACY_SESSION_ID) return API_PROVIDER;
    const session = (apiSessions || []).find(
      (item) => item && item.id === activeApiSession
    );
    return sessionProvider(session) || "invalid";
  }

  const providerHooksReady = (
    typeof appFetch === "function" &&
    typeof renderSessionList === "function" &&
    typeof activateSession === "function" &&
    typeof resetServerHistoryCache === "function" &&
    typeof startChat === "function" &&
    typeof setSessionPopover === "function" &&
    typeof showToast === "function" &&
    typeof LEGACY_SESSION_ID !== "undefined" &&
    typeof SESSION_PICK_KEY !== "undefined" &&
    typeof apiSessions !== "undefined" &&
    typeof activeApiSession !== "undefined"
  );

  if (!providerHooksReady) {
    console.warn("[p3-provider] session hooks unavailable");
    return;
  }

  let apiCreateButton = null;
  let codexCreateButton = null;
  let createInFlight = false;
  let capabilityRefreshInFlight = null;
  const deleteInFlight = new Set();

  function setCreateButtonsDisabled(disabled) {
    if (apiCreateButton) apiCreateButton.disabled = !!disabled;
    if (codexCreateButton) {
      const unavailable = !providerCanCreate(CODEX_PROVIDER);
      codexCreateButton.hidden = unavailable;
      codexCreateButton.disabled = !!disabled || unavailable;
      codexCreateButton.setAttribute("aria-hidden", unavailable ? "true" : "false");
    }
  }

  function syncProviderCreateControls() {
    setCreateButtonsDisabled(createInFlight);
  }

  async function loadProviderCapabilities() {
    resetProviderCapabilities();
    if (!secret) {
      syncProviderCreateControls();
      return providerCapabilities;
    }

    try {
      const response = await appFetch("/app/provider/capabilities");
      if (!response.ok) throw new Error(`provider_capabilities_${response.status}`);
      const payload = await response.json();
      const webSessions = payload?.web_sessions;
      const providers = webSessions?.providers;
      if (
        payload?.ok !== true ||
        payload?.contract_version !== 1 ||
        !webSessions ||
        webSessions.default_provider !== API_PROVIDER ||
        webSessions.provider_immutable !== true ||
        !providers?.api ||
        providers.api.create !== true ||
        !providers?.codex ||
        typeof providers.codex.create !== "boolean" ||
        providers.codex.text_only !== true
      ) {
        throw new Error("provider_capabilities_invalid");
      }
      providerCapabilities = webSessions;
    } catch (error) {
      resetProviderCapabilities();
      const category = String(error?.message || error || "");
      if (category !== "401") {
        console.warn("[p3-provider] capability refresh failed; API-only", error);
      }
    }

    syncProviderCreateControls();
    return providerCapabilities;
  }

  function refreshProviderCapabilities() {
    if (!capabilityRefreshInFlight) {
      const refresh = loadProviderCapabilities();
      capabilityRefreshInFlight = refresh;
      void refresh.finally(() => {
        if (capabilityRefreshInFlight === refresh) {
          capabilityRefreshInFlight = null;
        }
      });
    }
    return capabilityRefreshInFlight;
  }

  function deleteButtonSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>';
  }

  async function deleteApiSession(session) {
    const sessionId = String(session?.id || "");
    if (!sessionId || sessionProvider(session) !== API_PROVIDER) return;
    if (deleteInFlight.has(sessionId) || !secret) return;

    const title = String(session?.title || "新的对话");
    const confirmed = window.confirm(
      `从窗口列表移除“${title}”？\n\n聊天消息会继续保留在服务器，不会物理删除。`
    );
    if (!confirmed) return;

    deleteInFlight.add(sessionId);
    renderSessionList();
    const previousActive = activeApiSession;

    try {
      const response = await appFetch(
        `/app/sessions/${encodeURIComponent(sessionId)}`,
        { method: "DELETE" }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || `session_delete_${response.status}`);
      }
      if (
        payload?.deleted?.id !== sessionId ||
        payload?.deleted?.provider !== API_PROVIDER ||
        payload?.deleted?.messages_deleted !== false ||
        !Array.isArray(payload?.sessions) ||
        typeof payload?.active_session !== "string"
      ) {
        throw new Error("session_delete_contract_mismatch");
      }

      apiSessions = payload.sessions;
      if (previousActive === sessionId) {
        await activateSession(payload.active_session || LEGACY_SESSION_ID);
      } else {
        activeApiSession = previousActive;
        try {
          localStorage.setItem(SESSION_PICK_KEY, activeApiSession);
        } catch (_) {}
        renderSessionList();
      }
      showToast("已移除窗口，聊天消息仍保留");
    } catch (error) {
      const category = String(error?.message || error || "");
      console.error("移除对话窗口失败：", error);
      if (category.includes("web_session_delete_forbidden")) {
        showToast("这个窗口暂不能删除");
      } else if (category !== "401") {
        showToast("移除窗口失败");
      }
    } finally {
      deleteInFlight.delete(sessionId);
      renderSessionList();
    }
  }

  function installDeleteControl(row, session, provider) {
    if (!row || !session || provider !== API_PROVIDER) return;

    const renameButton = row.querySelector("button.session-rename");
    let actions = row.querySelector(".p3-session-row-actions");
    if (!actions) {
      actions = document.createElement("span");
      actions.className = "p3-session-row-actions";
      actions.style.display = "inline-flex";
      actions.style.alignItems = "center";
      actions.style.gap = "5px";
      actions.style.marginLeft = "auto";
      actions.style.flexShrink = "0";
      if (renameButton) {
        row.insertBefore(actions, renameButton);
        renameButton.style.marginLeft = "0";
        actions.appendChild(renameButton);
      } else {
        row.appendChild(actions);
      }
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = "session-rename p3-session-delete";
    button.dataset.deleteSession = session.id;
    button.setAttribute("aria-label", "移除窗口");
    button.title = "移除窗口（保留服务器聊天消息）";
    button.style.marginLeft = "0";
    button.innerHTML = deleteButtonSvg();
    button.disabled = deleteInFlight.has(session.id);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      void deleteApiSession(session);
    }, true);
    actions.appendChild(button);
  }

  const originalRenderSessionList = renderSessionList;
  renderSessionList = function renderProviderAwareSessionList() {
    originalRenderSessionList();
    if (!sessionList) return;

    sessionList.querySelectorAll("[data-session]").forEach((row) => {
      const sid = row.dataset.session || "";
      if (!sid || sid === LEGACY_SESSION_ID) return;
      const session = (apiSessions || []).find((item) => item && item.id === sid);
      if (!session) return;
      const provider = sessionProvider(session);
      row.dataset.provider = provider || "";
      const meta = row.querySelector(".session-meta");
      if (meta) {
        meta.textContent = `${providerLabel(provider)} · since #${session.since_id || 0}`;
      }
      installDeleteControl(row, session, provider);
    });
    syncProviderCreateControls();
  };

  async function createProviderSession(provider) {
    if (!VALID_PROVIDERS.has(provider)) {
      throw new Error("invalid_session_provider");
    }
    if (createInFlight || !secret) return null;

    // Re-read server capability immediately before a Codex creation. A stale UI
    // must never turn a rejected Codex request into an API session.
    if (provider === CODEX_PROVIDER) {
      await refreshProviderCapabilities();
    }
    if (!providerCanCreate(provider)) {
      showToast(provider === CODEX_PROVIDER ? "Codex 尚未启用" : "API 对话创建失败");
      return null;
    }

    createInFlight = true;
    setCreateButtonsDisabled(true);

    try {
      const response = await appFetch("/app/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activate: true,
          title: provider === CODEX_PROVIDER ? "Codex 对话" : "新的对话",
          provider,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || `sessions ${response.status}`);
      }

      const created = payload?.created;
      if (!created?.id) throw new Error("session_create_missing_result");
      const createdProvider = sessionProvider(created);
      if (createdProvider !== provider) {
        // A backend that ignores provider must not silently turn a requested
        // Codex window into API. Treat the response as a contract failure.
        throw new Error("session_provider_mismatch");
      }

      apiSessions = Array.isArray(payload.sessions)
        ? payload.sessions
        : [
            created,
            ...(apiSessions || []).filter((session) => session.id !== created.id),
          ];
      activeApiSession = payload.active_session || created.id;

      try {
        localStorage.setItem(SESSION_PICK_KEY, activeApiSession);
      } catch (_) {}

      resetServerHistoryCache();
      renderSessionList();
      setSessionPopover(false);
      startChat([]);
      showToast(provider === CODEX_PROVIDER ? "已开启 Codex 对话" : "已开启 API 对话");
      return created;
    } catch (error) {
      console.error("新建 provider 会话失败：", error);
      showToast(provider === CODEX_PROVIDER ? "Codex 对话创建失败" : "API 对话创建失败");
      return null;
    } finally {
      createInFlight = false;
      syncProviderCreateControls();
    }
  }

  function installProviderCreateControls() {
    if (!sessionNewBtn || !sessionNewBtn.parentElement) return;
    apiCreateButton = sessionNewBtn;
    apiCreateButton.textContent = "+ API";
    apiCreateButton.dataset.provider = API_PROVIDER;
    apiCreateButton.title = "新建 API 对话";

    let actions = document.getElementById("p3SessionCreateActions");
    if (!actions) {
      actions = document.createElement("span");
      actions.id = "p3SessionCreateActions";
      actions.style.display = "inline-flex";
      actions.style.alignItems = "center";
      actions.style.gap = "6px";
      apiCreateButton.parentElement.insertBefore(actions, apiCreateButton);
      actions.appendChild(apiCreateButton);
    }

    codexCreateButton = document.getElementById("sessionNewCodexBtn");
    if (!codexCreateButton) {
      codexCreateButton = document.createElement("button");
      codexCreateButton.id = "sessionNewCodexBtn";
      codexCreateButton.className = apiCreateButton.className || "session-new";
      codexCreateButton.type = "button";
      codexCreateButton.textContent = "+ Codex";
      codexCreateButton.dataset.provider = CODEX_PROVIDER;
      codexCreateButton.title = "新建 Codex 对话";
      actions.appendChild(codexCreateButton);
    }

    // Default before the authenticated capability read is API-only.
    syncProviderCreateControls();

    // The canonical shell registered its old no-provider listener before this
    // injected adapter runs. Capture + stopImmediatePropagation makes the existing
    // button explicitly API without editing index.html.
    apiCreateButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      void createProviderSession(API_PROVIDER);
    }, true);

    codexCreateButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void createProviderSession(CODEX_PROVIDER);
    });
  }

  /* ── P3-C text-only boundary for Codex Web sessions ─────────────────── */
  if (typeof apiSend === "function") {
    const originalApiSend = apiSend;
    apiSend = async function providerAwareApiSend(text, attachments) {
      const provider = activeSessionProvider();
      if (attachments && attachments.length && provider !== API_PROVIDER) {
        throw new Error(provider === CODEX_PROVIDER ? "codex_text_only" : "invalid_session_provider");
      }
      return originalApiSend(text, attachments);
    };
  } else {
    console.warn("[p3-provider] apiSend hook unavailable");
  }

  if (typeof sendOneFile === "function") {
    const originalSendOneFile = sendOneFile;
    sendOneFile = async function providerAwareSendOneFile(file) {
      const provider = activeSessionProvider();
      if (provider === CODEX_PROVIDER) {
        showToast("Codex 窗口当前仅支持文本");
        return;
      }
      if (provider !== API_PROVIDER) {
        showToast("Provider 状态异常，附件未发送");
        return;
      }
      return originalSendOneFile(file);
    };
  } else {
    console.warn("[p3-provider] sendOneFile hook unavailable");
  }

  installProviderCreateControls();
  renderSessionList();

  if (typeof sessionBtn !== "undefined" && sessionBtn) {
    // Refresh capability whenever the user opens the session surface. The shell's
    // existing click handler may render immediately; this refresh only tightens the
    // controls when the authenticated server result arrives.
    sessionBtn.addEventListener("click", () => {
      void refreshProviderCapabilities().then(() => renderSessionList());
    }, true);
  }

  if (secret) {
    queueMicrotask(() => {
      void refreshProviderCapabilities().then(() => renderSessionList());
    });
  }

  // Stable logic-only adapter for a future UI rewrite. New visual components can
  // call these functions without duplicating provider-routing rules.
  window.GuiTingSessionProvider = Object.freeze({
    API_PROVIDER,
    CODEX_PROVIDER,
    readProvider: sessionProvider,
    createSession: createProviderSession,
    deleteSession: deleteApiSession,
    refreshCapabilities: refreshProviderCapabilities,
    canCreate: providerCanCreate,
    activeProvider: activeSessionProvider,
  });
})();

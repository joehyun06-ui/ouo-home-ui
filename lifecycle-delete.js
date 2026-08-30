/* OUO Home — P3-E active Codex lifecycle delete.

   This layer runs after the durable provider/session adapter. It only adds a
   destructive control for exact backend rows whose provider is Codex but whose
   shared delete authority is not yet true. The backend remains authoritative at
   every step: retire first, re-read authority, then hard-delete. Any uncertainty
   stops the chain before the next destructive operation.
*/
(() => {
  "use strict";

  const CODEX_PROVIDER = "codex";
  const lifecycleInFlight = new Set();

  function adapter() {
    const value = window.GuiTingSessionProvider;
    return value &&
      typeof value.readProvider === "function" &&
      typeof value.refreshDeleteState === "function"
      ? value
      : null;
  }

  function exactSession(sessionId) {
    if (!Array.isArray(apiSessions)) return null;
    const matches = apiSessions.filter((item) => item && item.id === sessionId);
    return matches.length === 1 ? matches[0] : null;
  }

  function isActiveCodexDeleteCandidate(session) {
    const api = adapter();
    return !!(
      api &&
      session &&
      api.readProvider(session) === CODEX_PROVIDER &&
      session.delete_allowed !== true
    );
  }

  function deleteButtonSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>';
  }

  function errorCategory(payload, fallback) {
    const value = payload?.error || payload?.detail || fallback;
    if (typeof value !== "string") return fallback;
    try {
      const parsed = JSON.parse(value);
      return typeof parsed?.error === "string" ? parsed.error : value;
    } catch (_) {
      return value;
    }
  }

  function validateRetire(payload, sessionId) {
    const retired = payload?.retired;
    if (
      payload?.ok !== true ||
      retired?.id !== sessionId ||
      retired?.provider !== CODEX_PROVIDER ||
      retired?.status !== "retired" ||
      retired?.delete_allowed !== true
    ) {
      throw new Error("web_session_retire_contract_mismatch");
    }
  }

  function validateDelete(payload, sessionId) {
    const deleted = payload?.deleted;
    if (
      deleted?.id !== sessionId ||
      deleted?.scope !== "session" ||
      deleted?.provider !== CODEX_PROVIDER ||
      deleted?.content_deleted !== true ||
      deleted?.memory_deleted !== false ||
      !Array.isArray(payload?.sessions) ||
      typeof payload?.active_session !== "string" ||
      typeof payload?.legacy_available !== "boolean" ||
      typeof payload?.legacy_delete_allowed !== "boolean"
    ) {
      throw new Error("session_delete_contract_mismatch");
    }
    return deleted;
  }

  async function lifecycleDelete(sessionId) {
    const sid = String(sessionId || "");
    const api = adapter();
    if (!sid || !api || !secret || lifecycleInFlight.has(sid)) return false;

    let retiredConfirmed = false;
    let deleteAttempted = false;
    let deleteCommitted = false;
    let confirmed = false;
    try {
      await api.refreshDeleteState();
      let current = exactSession(sid);
      if (!current) throw new Error("web_session_not_found");
      if (api.readProvider(current) !== CODEX_PROVIDER) {
        throw new Error("web_session_retire_forbidden");
      }

      // A concurrent operator may already have retired this row. Delegate to the
      // existing hard-delete adapter before this lifecycle flow has asked for any
      // confirmation, so the user still sees exactly one destructive prompt.
      if (current.delete_allowed === true) {
        return !!(await api.deleteSession(current));
      }

      const title = String(current.title || "Codex 对话");
      confirmed = window.confirm(
        `将安全退役并永久删除“${title}”的聊天记录和未共享附件。\n\n如果 Codex 仍有任务在运行，操作会被拒绝。已形成的 Memory 不会自动删除。此操作不可恢复。`
      );
      if (!confirmed) return false;

      lifecycleInFlight.add(sid);
      renderSessionList();

      const retireResponse = await appFetch(
        `/app/sessions/${encodeURIComponent(sid)}/retire`,
        { method: "POST" }
      );
      const retirePayload = await retireResponse.json().catch(() => ({}));
      if (!retireResponse.ok) {
        throw new Error(errorCategory(retirePayload, `session_retire_${retireResponse.status}`));
      }
      validateRetire(retirePayload, sid);
      retiredConfirmed = true;

      // Never trust the retire response alone. Re-read the shared session/delete
      // authority and require the exact same Codex row to be independently marked
      // deletable before issuing DELETE.
      const refreshed = await api.refreshDeleteState();
      if (!refreshed) throw new Error("web_session_retire_unavailable");
      current = exactSession(sid);
      if (
        !current ||
        api.readProvider(current) !== CODEX_PROVIDER ||
        current.delete_allowed !== true
      ) {
        throw new Error("web_session_retire_unavailable");
      }

      const previousActive = activeApiSession;
      // From this point on, a transport or response-contract failure cannot prove
      // whether the server committed the destructive operation. Never describe it
      // as "not deleted" and never retry automatically.
      deleteAttempted = true;
      const deleteResponse = await appFetch(
        `/app/sessions/${encodeURIComponent(sid)}`,
        { method: "DELETE" }
      );
      const deletePayload = await deleteResponse.json().catch(() => ({}));
      if (!deleteResponse.ok) {
        throw new Error(errorCategory(deletePayload, `session_delete_${deleteResponse.status}`));
      }
      const deleted = validateDelete(deletePayload, sid);
      deleteCommitted = true;

      // Re-read once more after hard-delete so later renders and quick-switch use
      // the server's surviving session set rather than any stale pre-delete row.
      const finalState = await api.refreshDeleteState();
      if (!finalState) throw new Error("session_delete_state_unavailable");

      if (previousActive === sid) {
        await activateSession(deletePayload.active_session || LEGACY_SESSION_ID);
      } else {
        renderSessionList();
      }

      if (Number(deleted.attachment_cleanup_failed || 0) > 0) {
        showToast("Codex 对话已删除，但有附件文件清理失败");
      } else {
        showToast("已安全退役并永久删除 Codex 对话");
      }
      return true;
    } catch (error) {
      const category = String(error?.message || error || "");
      console.error("Codex 生命周期删除失败：", error);

      if (deleteCommitted) {
        showToast("Codex 对话已永久删除，但列表状态刷新失败；请刷新页面");
      } else if (category.includes("web_session_delete_job_active")) {
        showToast("Codex 对话仍有任务在运行，稍后再删除");
      } else if (
        category.includes("web_session_deleted") ||
        category.includes("web_session_not_found")
      ) {
        showToast("这个 Codex 对话已经不存在");
      } else if (deleteAttempted) {
        showToast("Codex 已安全退役；删除结果不确定，请刷新确认，未自动重试");
      } else if (retiredConfirmed) {
        showToast("Codex 已安全退役，但未继续删除；可稍后重试");
      } else if (
        category.includes("web_session_retire_forbidden") ||
        category.includes("web_session_provider")
      ) {
        showToast("Provider 状态已变化，未删除任何内容");
      } else if (category !== "401") {
        showToast("Codex 安全退役状态不确定，未继续删除");
      }

      try { await api.refreshDeleteState(); } catch (_) {}
      return false;
    } finally {
      if (confirmed) lifecycleInFlight.delete(sid);
      renderSessionList();
    }
  }

  function installLifecycleControl(row, session) {
    if (!row || !session || !isActiveCodexDeleteCandidate(session)) return;
    // Retired/deletable Codex is already handled by autonomous-sync's ordinary
    // hard-delete control. Never add a second trash button.
    if (row.querySelector(".p3-session-delete")) return;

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
    button.className = "session-rename p3-session-delete p3-codex-lifecycle-delete";
    button.dataset.lifecycleDeleteSession = session.id;
    button.setAttribute("aria-label", "安全退役并永久删除 Codex 对话");
    button.title = "安全退役并永久删除 Codex 对话";
    button.style.marginLeft = "0";
    button.innerHTML = deleteButtonSvg();
    button.disabled = lifecycleInFlight.has(session.id);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      void lifecycleDelete(session.id);
    }, true);
    actions.appendChild(button);
  }

  const hooksReady = (
    adapter() &&
    typeof renderSessionList === "function" &&
    typeof appFetch === "function" &&
    typeof activateSession === "function" &&
    typeof apiSessions !== "undefined" &&
    typeof activeApiSession !== "undefined" &&
    typeof LEGACY_SESSION_ID !== "undefined" &&
    typeof showToast === "function"
  );
  if (!hooksReady) {
    console.warn("[p3-lifecycle-delete] hooks unavailable");
    return;
  }

  const originalRenderSessionList = renderSessionList;
  renderSessionList = function renderLifecycleDeleteControls() {
    originalRenderSessionList();
    if (!sessionList) return;
    sessionList.querySelectorAll("[data-session]").forEach((row) => {
      const sid = row.dataset.session || "";
      if (!sid || sid === LEGACY_SESSION_ID) return;
      const session = exactSession(sid);
      if (session) installLifecycleControl(row, session);
    });
  };

  if (typeof sessionBtn !== "undefined" && sessionBtn) {
    sessionBtn.addEventListener("click", () => {
      const api = adapter();
      if (!api) return;
      void api.refreshDeleteState().finally(() => renderSessionList());
    }, true);
  }

  renderSessionList();

  window.GuiTingLifecycleDelete = Object.freeze({
    deleteSession: lifecycleDelete,
    isCandidate: isActiveCodexDeleteCandidate,
  });
})();

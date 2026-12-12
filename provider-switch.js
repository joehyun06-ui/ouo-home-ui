/* OUO Home — P3 API/Codex quick switch.

   Provider authority remains immutable per Web session. This UI never rewrites a
   session provider: it activates a reusable session for the requested provider or,
   when none is serviceable, asks the existing provider adapter to create one.
*/
(() => {
  "use strict";

  const API_PROVIDER = "api";
  const CODEX_PROVIDER = "codex";
  const VALID_PROVIDERS = new Set([API_PROVIDER, CODEX_PROVIDER]);
  let switchInFlight = false;
  let apiButton = null;
  let codexButton = null;

  function adapter() {
    const value = window.GuiTingSessionProvider;
    return value && typeof value.readProvider === "function" ? value : null;
  }

  function currentProvider() {
    const api = adapter();
    return api && typeof api.activeProvider === "function"
      ? api.activeProvider()
      : "invalid";
  }

  function reusableSession(provider) {
    const api = adapter();
    if (!api || !Array.isArray(apiSessions)) return null;
    const matches = apiSessions.filter((session) => {
      if (!session || api.readProvider(session) !== provider) return false;
      // Retired Codex rows become deletable and must never be reused for generation.
      if (provider === CODEX_PROVIDER && session.delete_allowed === true) return false;
      return true;
    });
    return matches.length ? matches[matches.length - 1] : null;
  }

  function buttonStyle(button, active, disabled) {
    button.disabled = !!disabled;
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.style.border = "0";
    button.style.borderRadius = "9px";
    button.style.padding = "6px 12px";
    button.style.minWidth = "64px";
    button.style.background = active ? "var(--seg-thumb)" : "transparent";
    button.style.color = active ? "var(--text)" : "var(--text-soft)";
    button.style.boxShadow = active ? "var(--seg-thumb-shadow)" : "none";
    button.style.font = "inherit";
    button.style.fontSize = "11.5px";
    button.style.fontWeight = active ? "500" : "400";
    button.style.cursor = disabled ? "default" : "pointer";
    button.style.opacity = disabled ? ".42" : "1";
    button.style.transition = "background .2s ease, color .2s ease, opacity .2s ease";
  }

  function syncButtons() {
    const api = adapter();
    if (!api || !apiButton || !codexButton) return;
    const active = currentProvider();
    const codexAvailable = typeof api.canCreate === "function" && api.canCreate(CODEX_PROVIDER);
    buttonStyle(apiButton, active === API_PROVIDER, switchInFlight);
    buttonStyle(
      codexButton,
      active === CODEX_PROVIDER,
      switchInFlight || (!codexAvailable && active !== CODEX_PROVIDER),
    );
    codexButton.title = codexAvailable || active === CODEX_PROVIDER
      ? "切换到 Codex"
      : "Codex 尚未启用";
  }

  async function refreshAuthority() {
    const api = adapter();
    if (!api) return;
    const work = [];
    if (typeof api.refreshCapabilities === "function") work.push(api.refreshCapabilities());
    if (typeof api.refreshDeleteState === "function") work.push(api.refreshDeleteState());
    if (work.length) await Promise.all(work);
  }

  async function switchProvider(provider) {
    if (!VALID_PROVIDERS.has(provider) || switchInFlight || !secret) return null;
    const api = adapter();
    if (!api) return null;
    if (currentProvider() === provider) {
      syncButtons();
      return activeApiSession || null;
    }

    switchInFlight = true;
    syncButtons();
    try {
      await refreshAuthority();
      const refreshed = adapter();
      if (!refreshed) throw new Error("provider_switch_adapter_unavailable");

      if (provider === CODEX_PROVIDER && !refreshed.canCreate(CODEX_PROVIDER)) {
        showToast("Codex 尚未启用");
        return null;
      }

      const candidate = reusableSession(provider);
      if (candidate) {
        await activateSession(candidate.id);
        if (currentProvider() !== provider) {
          throw new Error("provider_switch_authority_mismatch");
        }
        showToast(provider === CODEX_PROVIDER ? "已切换到 Codex" : "已切换到 API");
        return candidate.id;
      }

      const created = await refreshed.createSession(provider);
      if (!created || refreshed.readProvider(created) !== provider) {
        throw new Error("provider_switch_create_failed");
      }
      return created.id;
    } catch (error) {
      const category = String(error?.message || error || "");
      console.error("Provider 切换失败：", error);
      if (category !== "401" && !category.includes("codex_generation_disabled")) {
        showToast("Provider 切换失败");
      }
      return null;
    } finally {
      switchInFlight = false;
      syncButtons();
    }
  }

  function makeButton(provider, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.switchProvider = provider;
    button.textContent = label;
    button.setAttribute("aria-label", `切换到 ${label}`);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void switchProvider(provider);
    });
    return button;
  }

  function install() {
    if (document.getElementById("p3ProviderQuickSwitch")) {
      syncButtons();
      return;
    }
    const popover = document.querySelector(".session-pop");
    const head = popover && popover.querySelector(".session-head");
    if (!popover || !head || !adapter()) return;

    const control = document.createElement("div");
    control.id = "p3ProviderQuickSwitch";
    control.setAttribute("role", "group");
    control.setAttribute("aria-label", "生成 Provider 切换");
    control.style.display = "grid";
    control.style.gridTemplateColumns = "1fr 1fr";
    control.style.gap = "3px";
    control.style.margin = "0 2px 8px";
    control.style.padding = "3px";
    control.style.borderRadius = "12px";
    control.style.background = "var(--seg-track)";

    apiButton = makeButton(API_PROVIDER, "API");
    codexButton = makeButton(CODEX_PROVIDER, "Codex");
    control.append(apiButton, codexButton);
    head.insertAdjacentElement("afterend", control);
    syncButtons();
  }

  function refresh() {
    install();
    void refreshAuthority().finally(() => syncButtons());
  }

  if (typeof sessionBtn !== "undefined" && sessionBtn) {
    sessionBtn.addEventListener("click", refresh, true);
  }

  queueMicrotask(refresh);

  window.GuiTingProviderSwitch = Object.freeze({
    switchProvider,
    currentProvider,
    refresh,
  });
})();
/* OUO Home — autonomous message backfill patch.
   The main shell already schedules backfill every 20s and on reconnect/foreground,
   but its built-in backfill() is intentionally empty. This patch fills that hook
   without exposing Supabase credentials in the browser: it reuses the authenticated
   /history API and merges only server messages the current page has not seen yet.

   NOTE: USE_MOCK only controls unfinished legacy relay features. The production
   chat/history path uses APP_API_BASE even while USE_MOCK=true, so backfill must
   never be disabled by USE_MOCK. */
(() => {
  "use strict";

  if (
    typeof backfill !== "function" ||
    typeof apiHistory !== "function" ||
    typeof mergeHistoryMessages !== "function"
  ) {
    console.warn("[autonomous-sync] chat backfill hooks unavailable");
    return;
  }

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
})();

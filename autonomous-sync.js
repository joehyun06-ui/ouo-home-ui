/* OUO Home — autonomous message backfill patch.
   The main shell already schedules backfill every 20s and on reconnect/foreground,
   but its built-in backfill() is intentionally empty. This small patch fills that
   hook without exposing Supabase credentials in the browser: it reuses the
   authenticated /history API and merges only server messages the current page
   has not seen yet. */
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
    if (backfillInFlight || document.hidden || USE_MOCK || !secret) return;
    backfillInFlight = true;

    try {
      const stick = nearBottom();

      // Ask for the recent authenticated history, not merely messages newer than
      // lastId. This also repairs autonomous rows that were inserted while the
      // page stayed open and are now older than a later locally-seen message.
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

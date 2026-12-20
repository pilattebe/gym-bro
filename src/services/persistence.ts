import { z } from "zod";
import type { AppData, LoadResult } from "../domain/model";
import {
  chronological,
  defaults,
  KEY,
  load,
  migrate,
  recoverActive,
  snapshot,
  validate,
} from "../domain/store";

export const DATABASE = "gym-bro";
function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () =>
      reject(transaction.error || new Error("Storage transaction failed."));
  });
}
function requested<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export class Persistence {
  queue: Promise<void>;
  revision: string | null;
  channel: BroadcastChannel | null;
  database: IDBDatabase | null = null;
  constructor() {
    this.queue = Promise.resolve();
    this.revision = null;
    this.channel =
      typeof BroadcastChannel === "function" ? new BroadcastChannel("gym-bro-storage") : null;
  }
  async open() {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("meta");
      request.result.createObjectStore("sessions", { keyPath: "id" });
    };
    const database = await requested(request);
    this.database = database;
    database.onversionchange = () => database.close();
  }
  async read(): Promise<unknown> {
    if (!this.database) throw new Error("Storage is not open.");
    const transaction = this.database.transaction(["meta", "sessions"], "readonly");
    const done = completed(transaction);
    const [rawMeta, rawSessions] = await Promise.all([
      requested<unknown>(transaction.objectStore("meta").get(KEY)),
      requested<unknown[]>(transaction.objectStore("sessions").getAll()),
    ]);
    await done;
    if (!rawMeta) return null;
    const meta = z
      .object({
        revision: z.string(),
        order: z.array(z.string()),
        data: z.record(z.string(), z.unknown()),
      })
      .parse(rawMeta);
    const sessions = z.array(z.looseObject({ id: z.string() })).parse(rawSessions);
    this.revision = meta.revision;
    const byId = new Map(sessions.map((s) => [s.id, s]));
    if (meta.order.some((id) => !byId.has(id)))
      throw new Error("A saved session record is missing.");
    return { ...meta.data, sessions: meta.order.map((id) => byId.get(id)) };
  }
  async load(): Promise<LoadResult> {
    let saved;
    try {
      await this.open();
      saved = await this.read();
      if (saved)
        return { data: recoverActive(migrate(validate(saved))), damaged: false, error: null };
      const legacy = load();
      if (!legacy.damaged) {
        await this.write(legacy.data);
        // Remove the legacy copy only after the complete database transaction succeeds.
        try {
          localStorage.removeItem(KEY);
        } catch {
          /* IndexedDB is authoritative after migration. */
        }
      }
      return legacy;
    } catch (error) {
      if (saved)
        return {
          data: defaults(),
          damaged: true,
          raw: JSON.stringify(saved),
          error:
            "Saved data could not be read. It has been preserved. Export the original file before replacing it.",
        };
      return {
        ...load(),
        damaged: true,
        error: `Saved data cannot be accessed. Existing records have not been replaced. ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  write(data: AppData, sessionId?: string | null): Promise<void> {
    const full = sessionId === undefined;
    let scoped;
    try {
      scoped = validate(
        snapshot(
          full
            ? data
            : {
                ...data,
                sessions: data.sessions.filter(
                  (s) => s.id === sessionId || s.id === data.active?.sessionId,
                ),
              },
        ),
      );
    } catch (error) {
      return Promise.reject(error);
    }
    const { sessions: checked, ...meta } = scoped;
    const sessions = full ? checked : sessionId ? checked.filter((s) => s.id === sessionId) : [];
    const order = chronological(
      data.sessions.filter(
        (s) => s.id === data.active?.sessionId || s.sets.some((set) => set.reps.length),
      ),
    ).map((s) => s.id);
    const task = this.queue
      .catch(() => {})
      .then(async () => {
        if (!this.database) throw new Error("Storage is not open.");
        const transaction = this.database.transaction(["meta", "sessions"], "readwrite");
        const done = completed(transaction);
        try {
          const store = transaction.objectStore("meta");
          const rawExisting = await requested<unknown>(store.get(KEY));
          const existing =
            rawExisting == null ? null : z.object({ revision: z.string() }).parse(rawExisting);
          if (existing && existing.revision !== this.revision)
            throw new Error(
              "Data changed in another window. Reload before saving to avoid overwriting it.",
            );
          const revision = crypto.randomUUID();
          store.put({ data: meta, order, revision }, KEY);
          const history = transaction.objectStore("sessions");
          if (full) history.clear();
          for (const s of sessions) history.put(s);
          await done;
          this.revision = revision;
          this.channel?.postMessage(revision);
        } catch (error) {
          try {
            transaction.abort();
          } catch {
            /* The failed transaction may already have aborted. */
          }
          await done.catch(() => {});
          throw error;
        }
      });
    this.queue = task;
    return task;
  }
  async replace(data: AppData) {
    await this.queue.catch(() => {});
    await this.read();
    await this.write(data);
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* An explicit replacement is already committed. */
    }
  }
}

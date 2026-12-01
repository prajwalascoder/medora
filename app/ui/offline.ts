import { openDB } from "idb";
import { api, type Q } from "./api";
export const openPacks = () =>
  openDB("medora-study", 1, {
    upgrade(db) {
      db.createObjectStore("packs", { keyPath: "id" });
      db.createObjectStore("pending", { keyPath: "key" });
    },
  });
export async function clearPacks() {
  const db = await openPacks();
  await Promise.all([db.clear("packs"), db.clear("pending")]);
  db.close();
}
export async function keepOwner(owner: string) {
  const db = await openPacks();
  try {
    const tx = db.transaction(["packs", "pending"], "readwrite");
    for (const name of ["packs", "pending"]) {
      const store = tx.objectStore(name);
      for (const row of await store.getAll())
        if (row.owner !== owner)
          await store.delete(name === "packs" ? row.id : row.key);
    }
    await tx.done;
  } finally {
    db.close();
  }
}
export async function savePack(
  id: string,
  questions: Q[],
  choices: Record<string, string | null> = {},
) {
  if (!("serviceWorker" in navigator))
    throw Error("Offline practice needs HTTPS or localhost.");
  await navigator.serviceWorker.register("/sw.js");
  const owner = (await api<{ id: string }>("auth/session")).id;
  const list = [];
  for (const q of questions) {
    const images = [
      ...q.render.segments,
      ...q.render.figures,
      ...q.render.options.flatMap((o) => o.images),
    ];
    if (q.render.mode === "unavailable")
      throw Error("This prompt is unavailable.");
    const blobs = await Promise.all(
      images.map(async (a) => {
        const r = await fetch(a.url);
        if (!r.ok || !r.headers.get("content-type")?.startsWith("image/"))
          throw Error("A source image could not be downloaded.");
        return {
          blob: await r.blob(),
          label:
            (q.render.options.find((o) => o.images.some((i) => i.id === a.id))
              ?.accessibleLabel || a.kind) +
            " · page " +
            a.page,
        };
      }),
    );
    list.push({
      id: q.id,
      choice: choices[q.id] || null,
      latex: q.render.latex,
      text: q.render.text,
      subject: q.subject,
      number: q.number,
      images: blobs,
      options: q.render.options.map((o) => ({ label: o.label, text: o.text })),
    });
  }
  const db = await openPacks();
  const prior = await db.get("packs", id);
  await db.put("packs", {
    id,
    owner,
    index: prior?.index || 0,
    questions: list,
  });
  db.close();
}
export async function syncPacks() {
  const db = await openPacks();
  try {
    const rows = await db.getAll("pending");
    if (!rows.length) return;
    const owner = (await api<{ id: string }>("auth/session")).id;
    for (const row of rows) {
      if (row.owner !== owner) continue;
      const result = await api<{ choice: string }>(
        "practice/" + row.session + "/questions/" + row.qid + "/response",
        "POST",
        { choice: row.choice },
      );
      const tx = db.transaction(["packs", "pending"], "readwrite");
      const pack = await tx.objectStore("packs").get(row.session);
      if (pack) {
        const q = pack.questions.find((q: { id: string }) => q.id === row.qid);
        if (q) q.choice = result.choice;
        await tx.objectStore("packs").put(pack);
      }
      await tx.objectStore("pending").delete(row.key);
      await tx.done;
    }
  } finally {
    db.close();
  }
}

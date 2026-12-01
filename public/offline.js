(async () => {
  const msg = document.querySelector("#status"),
    wrap = document.querySelector("#question");
  const req = (r) =>
    new Promise((ok, no) => {
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  const open = indexedDB.open("medora-study", 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("packs", { keyPath: "id" });
    open.result.createObjectStore("pending", { keyPath: "key" });
  };
  const db = await req(open),
    rows = await req(db.transaction("packs").objectStore("packs").getAll());
  const add = (parent, tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  let urls = [];
  if (!rows.length)
    msg.textContent = "No practice sessions saved on this device.";
  for (const pack of rows) {
    const b = add(
      document.querySelector("#packs"),
      "button",
      pack.questions[0].subject + " · " + pack.questions.length + " questions",
    );
    b.onclick = () =>
      show(pack, Math.min(pack.index || 0, pack.questions.length - 1));
  }
  async function show(pack, i) {
    urls.forEach(URL.revokeObjectURL);
    urls = [];
    wrap.replaceChildren();
    msg.textContent = "";
    pack.index = i;
    await req(
      db.transaction("packs", "readwrite").objectStore("packs").put(pack),
    );
    const q = pack.questions[i],
      key = pack.id + ":" + q.id;
    const prior = await req(
      db.transaction("pending").objectStore("pending").get(key),
    );
    add(wrap, "h2", "Question " + (i + 1) + " of " + pack.questions.length);
    if (q.text) add(wrap, "pre", q.text);
    for (const formula of q.latex || []) add(wrap, "pre", formula);
    for (const image of q.images) {
      const img = add(wrap, "img", "");
      img.alt = image.label;
      img.src = URL.createObjectURL(image.blob);
      urls.push(img.src);
    }
    for (const o of q.options) {
      const label = add(wrap, "label", ""),
        radio = add(label, "input", "");
      radio.type = "radio";
      radio.name = "answer";
      radio.checked = (q.choice || prior?.choice) === o.label;
      radio.disabled = !!q.choice;
      label.append(document.createTextNode(o.label + " " + (o.text || "")));
      radio.onchange = async () => {
        await req(
          db
            .transaction("pending", "readwrite")
            .objectStore("pending")
            .put({
              key,
              session: pack.id,
              qid: q.id,
              choice: o.label,
              owner: pack.owner,
            }),
        );
        msg.textContent = "Saved on this device.";
      };
    }
    if (i > 0)
      add(wrap, "button", "Previous").onclick = () => show(pack, i - 1);
    if (i + 1 < pack.questions.length)
      add(wrap, "button", "Next").onclick = () => show(pack, i + 1);
  }
})().catch(
  () =>
    (document.querySelector("#status").textContent =
      "Saved practice could not be opened."),
);

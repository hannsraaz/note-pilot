// Only compare labels in the current semester. Keep course codes and qualifiers.
function subjectKey(name) {
  return name.toLowerCase()
    .replace(/\be[ -]?commerce\b/g, "ecommerce")
    .replace(/\s*&\s*/g, " and ")
    .replace(/[-‐‑–—]+/g, " ")
    .replace(/\s+/g, " ").trim()
    .split(" ").map(word => {
      if (!/^[a-z]{5,}$/.test(word)) return word;
      return word.replace(/([^sui])s$/, "$1")
        .replace(/ph/g, "f").replace(/ck/g, "k")
        .replace(/([bcdfghjklmnpqrstvwxyz])\1+/g, "$1");
    }).join(" ");
}

export function groupSubjects(notes) {
  const groups = new Map();
  const byNote = new Map();
  for (const note of notes) {
    const label = note.subject?.trim().replace(/\s+/g, " ") || "Uncategorized";
    const key = subjectKey(label);
    if (!groups.has(key)) groups.set(key, { key, name: label, count: 0, labels: new Map() });
    const group = groups.get(key);
    group.count++;
    byNote.set(note, group);
    const count = (group.labels.get(label) || 0) + 1;
    group.labels.set(label, count);
    if (count > group.labels.get(group.name)) group.name = label;
  }
  return { groups, byNote };
}

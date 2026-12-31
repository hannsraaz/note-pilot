package io.github.hannsraaz.notepilot;

import java.util.*;

// Mirrors js/modules/subjects.js. Build only from notes in the current scope.
final class SubjectGroups {
    static final String ALL = "All subjects";
    private static final class Group {
        String name;
        final Map<String,Integer> labels = new HashMap<>();
    }
    private final Map<String,Group> groups = new HashMap<>();
    private final Map<String,Group> byLabel = new HashMap<>();

    private static String key(String label) {
        String[] words = label.toLowerCase(Locale.ROOT)
            .replaceAll("\\be[ -]?commerce\\b", "ecommerce")
            .replace("&", " and ").replaceAll("[-‐‑–—]+", " ").trim().split("\\s+");
        for (int i = 0; i < words.length; i++) {
            if (!words[i].matches("[a-z]{5,}")) continue;
            words[i] = words[i].replaceFirst("([^sui])s$", "$1")
                .replace("ph", "f").replace("ck", "k")
                .replaceAll("([bcdfghjklmnpqrstvwxyz])\\1+", "$1");
        }
        return String.join(" ", words);
    }

    void add(String raw) {
        String label = raw.replaceAll("[\\s\\p{Z}]+", " ").trim();
        if (label.isEmpty()) label = "Uncategorized";
        Group group = groups.computeIfAbsent(key(label), k -> new Group());
        byLabel.put(raw, group);
        int count = group.labels.merge(label, 1, Integer::sum);
        if (group.name == null || count > group.labels.get(group.name)) group.name = label;
    }

    ArrayList<String> choices() {
        ArrayList<String> names = new ArrayList<>();
        for (Group group : groups.values()) names.add(group.name);
        names.sort(String.CASE_INSENSITIVE_ORDER);
        names.add(0, ALL);
        return names;
    }

    String resolve(String previous) {
        if (ALL.equals(previous)) return ALL;
        Group group = groups.get(key(previous));
        return group == null ? ALL : group.name;
    }

    Set<String> matching(String term) {
        Set<String> names = new HashSet<>();
        if (!term.isEmpty()) for (Group group : groups.values())
            for (String label : group.labels.keySet())
                if (label.toLowerCase(Locale.ROOT).contains(term)) names.add(group.name);
        return names;
    }

    String name(String raw) { return byLabel.get(raw).name; }
}

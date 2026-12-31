using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

// Mirrors js/modules/subjects.js for the current branch and semester.
internal sealed class SubjectGroups {
    public const string All = "All subjects";
    sealed class Group {
        public string Name;
        public readonly Dictionary<string,int> Labels = new Dictionary<string,int>();
    }
    readonly Dictionary<string,Group> groups = new Dictionary<string,Group>();
    readonly Dictionary<string,Group> byLabel = new Dictionary<string,Group>();

    static string Key(string label) {
        string text = Regex.Replace(label.ToLowerInvariant(), @"\be[ -]?commerce\b", "ecommerce");
        text = Regex.Replace(text.Replace("&", " and "), "[-‐‑–—]+", " ");
        var words = Regex.Split(text.Trim(), @"\s+");
        for (int i=0; i<words.Length; i++) {
            if (!Regex.IsMatch(words[i], "^[a-z]{5,}$")) continue;
            string word = Regex.Replace(words[i], "([^sui])s$", "$1").Replace("ph","f").Replace("ck","k");
            words[i] = Regex.Replace(word, @"([bcdfghjklmnpqrstvwxyz])\1+", "$1");
        }
        return String.Join(" ", words);
    }

    public void Add(string raw) {
        string label = Regex.Replace((raw ?? "").Trim(), @"\s+", " ");
        if (label.Length == 0) label = "Uncategorized";
        string key = Key(label);
        Group group;
        if (!groups.TryGetValue(key, out group)) groups[key] = group = new Group();
        byLabel[raw ?? ""] = group;
        int count;
        group.Labels.TryGetValue(label, out count);
        group.Labels[label] = count + 1;
        if (group.Name == null || count + 1 > group.Labels[group.Name]) group.Name = label;
    }

    public string[] Choices() {
        return new[]{All}.Concat(groups.Values.Select(g=>g.Name).OrderBy(s=>s,StringComparer.OrdinalIgnoreCase)).ToArray();
    }
    public string Resolve(string previous) {
        Group group;
        return previous != null && previous != All && groups.TryGetValue(Key(previous),out group) ? group.Name : All;
    }
    public HashSet<string> Matching(string term) {
        return new HashSet<string>(groups.Values.Where(g=>term.Length>0 &&
            g.Labels.Keys.Any(label=>label.IndexOf(term,StringComparison.OrdinalIgnoreCase)>=0)).Select(g=>g.Name));
    }
    public string Name(string raw) { return byLabel[raw ?? ""].Name; }
}

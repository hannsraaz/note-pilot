export const FIREBASE_SDK_VERSION = "12.13.0";

export const SEMESTERS = [
  "Semester 1",
  "Semester 2",
  "Semester 3",
  "Semester 4",
  "Semester 5",
  "Semester 6",
  "Semester 7",
  "Semester 8"
];

export const CATEGORIES = [
  "Lecture Notes",
  "Exam Prep",
  "Lab Manual",
  "Assignment Guide",
  "Reference",
  "Project Notes"
];

export const BRANCHES = [
  ["IT", "Information Technology"],
  ["CSE", "Computer Science & Engineering"],
  ["ME", "Mechanical Engineering"],
  ["ECE", "Electronics and Communication Engineering"]
];

let currentBranch;
export function getBranch(refresh = false) {
  if (refresh || currentBranch === undefined) {
    currentBranch = "";
    try {
      const saved = localStorage.getItem("notepilot_branch");
      if (BRANCHES.some(([code]) => code === saved)) currentBranch = saved;
    } catch { /* Browsing also works without persistent storage. */ }
  }
  return currentBranch;
}

export function rememberBranch(code) {
  if (!BRANCHES.some(([id]) => id === code)) return;
  currentBranch = code;
  try { localStorage.setItem("notepilot_branch", code); } catch { /* Keep the in-page choice. */ }
}

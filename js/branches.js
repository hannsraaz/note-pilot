import { BRANCHES, getBranch, rememberBranch } from "./modules/constants.js";
import { openFrom } from "./modules/motion.js";

export function initBranchPicker() {
  const picker = document.createElement("dialog");
  picker.id = "branchPicker";
  picker.className = "glass";
  picker.dataset.refract = "";
  picker.setAttribute("aria-labelledby", "branchTitle");
  picker.innerHTML = `
    <div class="branch-heading">
      <h2 id="branchTitle">Choose a branch</h2>
      <button type="button" class="np-icon-btn" aria-label="Close branch picker" data-close>×</button>
    </div>
    ${BRANCHES.map(([code, name]) => `
      <button type="button" data-branch="${code}">
        <span>${code}</span><strong>${name}</strong><i aria-hidden="true"></i>
      </button>`).join("")}`;
  document.body.append(picker);

  const triggers = document.querySelectorAll("[data-branch-switch]");
  const label = document.getElementById("libraryBranch");
  let current = getBranch();
  function render() {
    for (const trigger of triggers) {
      trigger.textContent = current ? current + " · Change branch" : "Change branch";
    }
    for (const option of picker.querySelectorAll("[data-branch]")) {
      const selected = option.dataset.branch === current;
      option.setAttribute("aria-pressed", String(selected));
      option.querySelector("i").textContent = selected ? "✓" : "";
    }
    if (label) {
      label.hidden = !current;
      label.textContent = BRANCHES.find(([id]) => id === current)?.[1] || "";
    }
  }

  function refresh(code) {
    if (current === code) return;
    current = code;
    render();
    document.dispatchEvent(new CustomEvent("branchchange", { detail: code }));
  }

  render();
  for (const trigger of triggers) {
    trigger.addEventListener("click", () => openFrom(picker, trigger));
  }
  picker.querySelector("[data-close]").onclick = () => picker.close();
  picker.addEventListener("click", event => {
    const option = event.target.closest("[data-branch]");
    if (!option) return;
    rememberBranch(option.dataset.branch);
    picker.close();
    refresh(getBranch());
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) refresh(getBranch(true));
  });
  if (location.hash === "#branchPicker") {
    history.replaceState(null, "", location.pathname + location.search);
    picker.showModal();
  }
  return picker;
}

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const ease = "cubic-bezier(.2,.85,.25,1)";

function play(element, frames, duration, delay = 0) {
  if (!reduced.matches && element.animate) {
    element.animate(frames, { duration, delay, easing: ease, fill: "backwards" });
  }
}

// Use the actual launcher's location even when the mobile toolbar reflows.
export function openFrom(dialog, trigger) {
  if (dialog.open) return;
  const origin = trigger.getBoundingClientRect();
  trigger.closest("dialog")?.close();
  dialog.showModal();
  if (reduced.matches) return;
  const box = dialog.getBoundingClientRect();
  const x = origin.left + origin.width / 2 - box.left - box.width / 2;
  const y = origin.top + origin.height / 2 - box.top - box.height / 2;
  const search = dialog.id === "searchModal";
  play(dialog, [
    { transform: `translate(${x}px,${y}px) scale(.12,.08)`, opacity: 0, borderRadius: "48px" },
    { transform: search ? "scale(.55,.96)" : "scale(.98,.96)", opacity: 1, offset: .48 },
    { transform: "scale(1)", opacity: 1 }
  ], search ? 430 : 340);
  if (search) play(dialog.querySelector("input"), [
    { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }
  ], 270, 120);
}

function glide(group) {
  const pill = document.createElement("span");
  pill.className = "gliding-pill";
  pill.ariaHidden = "true";
  group.prepend(pill);
  const align = () => {
    const active = group.querySelector('[aria-pressed="true"]');
    if (!active) return;
    pill.style.width = active.offsetWidth + "px";
    pill.style.transform = `translateX(${active.offsetLeft}px)`;
  };
  align();
  new MutationObserver(align).observe(group, { subtree: true, attributeFilter: ["aria-pressed"] });
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(align);
    group.querySelectorAll("button").forEach(button => observer.observe(button));
  }
}

function handoff(list) {
  new MutationObserver(records => {
    const placeholder = ".skeleton-grid,.np-skeleton-list-item";
    if (reduced.matches || list.querySelector(placeholder) ||
        !records.some(record => [...record.removedNodes].some(node => node.matches?.(placeholder)))) return;
    [...list.children].slice(0, 12).forEach((item, i) => play(item, [
      { opacity: 0, transform: "translateY(7px)" },
      { opacity: 1, transform: "translateY(0)" }
    ], 320, Math.min(i, 5) * 32));
  }).observe(list, { childList: true });
}

// Pointer deletion commits only on release inside the same control.
// Keyboard and assistive clicks use the confirmation path without a timer.
function holdToDelete() {
  const selector = '[data-note-action="delete"],[data-comment-action="delete"]';
  let hold;
  let ready;
  function reset() {
    hold?.button.removeEventListener("pointerleave", reset);
    hold?.button.classList.remove("holding", "armed");
    clearTimeout(hold?.timer);
    hold = null;
    ready = null;
  }
  document.addEventListener("pointerdown", event => {
    reset();
    const button = event.target.closest(selector);
    if (!button || event.button !== 0 || !event.isPrimary) return;
    hold = { button, id: event.pointerId };
    button.classList.add("holding");
    hold.timer = setTimeout(() => button.classList.add("armed"), 750);
    button.addEventListener("pointerleave", reset, { once: true });
  });
  document.addEventListener("pointerup", event => {
    if (!hold || event.pointerId !== hold.id) return;
    const { button } = hold;
    const inside = button.contains(document.elementFromPoint(event.clientX, event.clientY));
    const armed = button.classList.contains("armed");
    reset();
    if (inside && armed) ready = button;
  });
  document.addEventListener("contextmenu", event => {
    if (hold && hold.button.contains(event.target)) event.preventDefault();
  });
  document.addEventListener("pointercancel", reset);
  window.addEventListener("blur", reset);
  document.addEventListener("click", event => {
    const button = event.target.closest(selector);
    if (!button) return;
    const allowed = event.detail ? ready === button :
      !button.dataset.commentAction || window.confirm("Delete this comment?");
    reset();
    if (!allowed) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
}

function dragTilt(zone) {
  zone.addEventListener("dragover", event => {
    if (reduced.matches) return;
    const box = zone.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - .5;
    const y = (event.clientY - box.top) / box.height - .5;
    zone.style.transform = `perspective(800px) rotateX(${-y*9}deg) rotateY(${x*9}deg)`;
  });
  for (const name of ["dragleave", "drop", "dragend"]) {
    zone.addEventListener(name, () => zone.style.removeProperty("transform"));
  }
}

function elasticPull(link) {
  link.addEventListener("pointermove", event => {
    if (reduced.matches || event.pointerType !== "mouse") return;
    const box = link.getBoundingClientRect();
    const x = (event.clientX - box.left - box.width / 2) * .1;
    const y = (event.clientY - box.top - box.height / 2) * .16;
    link.style.translate = `${x}px ${y}px`;
  });
  const release = () => link.style.removeProperty("translate");
  link.addEventListener("pointerdown", event => {
    if (event.pointerType !== "mouse" && !reduced.matches) link.style.translate = "0 4px";
  });
  for (const name of ["pointerleave", "pointerup", "pointercancel"]) link.addEventListener(name, release);
}

export function initMotion() {
  document.querySelectorAll(".auth-tabs,.segments").forEach(glide);
  document.querySelectorAll("#recentGrid,#notesGrid,#trendingSidebar").forEach(handoff);
  document.querySelectorAll("#dropzone").forEach(dragTilt);
  document.querySelectorAll(".np-hero-actions a").forEach(elasticPull);
  if (document.querySelector("#uploadsGrid,#likeButton")) holdToDelete();
}

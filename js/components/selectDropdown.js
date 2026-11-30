import { mobileIcon } from "../../assets/icons.js";

const dropdowns = new WeakMap();
let dropdownId = 0;
let observer;

function refreshOptions(select, control) {
  const { trigger, triggerLabel, menu, close } = control;
  menu.replaceChildren();
  Array.from(select.options).forEach((option, index) => {
    const item = document.createElement("div");
    item.id = `${control.id}-option-${index}`;
    item.className = "select-dropdown-option";
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(option.selected));
    if (option.disabled) item.setAttribute("aria-disabled", "true");
    item.textContent = option.textContent;
    item.addEventListener("pointerenter", () => control.setActive(index));
    item.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.stopPropagation();
    });
    item.addEventListener("click", (event) => {
      event.stopPropagation();
      control.choose(index);
    });
    menu.append(item);
  });
  triggerLabel.textContent = select.options[select.selectedIndex]?.textContent || "";
  trigger.disabled = select.disabled;
  if (select.required) trigger.setAttribute("aria-required", "true");
  else trigger.removeAttribute("aria-required");
  close();
}

function enhanceSelect(select) {
  if (select.dataset.selectDropdownEnhanced === "true") return;
  const existingWrapper = select.closest(".filter-select");
  const wrapper = existingWrapper || document.createElement("div");
  const width = Math.ceil(select.getBoundingClientRect().width);
  const trigger = document.createElement("button");
  const triggerLabel = document.createElement("span");
  const mobileChevron = document.createElement("span");
  const menu = document.createElement("div");
  const id = `select-dropdown-${++dropdownId}`;
  const labels = Array.from(select.labels || []).map((label) => label.textContent.trim()).filter(Boolean);
  const fieldLabel = select.closest(".field")?.querySelector("label")?.textContent.trim();
  const accessibleName = select.getAttribute("aria-label") || labels.join(" ") || fieldLabel || select.name || "Select an option";
  let activeIndex = -1;

  wrapper.classList.add("select-dropdown");
  if (select.classList.contains("compact-select")) wrapper.classList.add("select-dropdown-compact");
  if (width > 0) wrapper.style.setProperty("--select-dropdown-width", `${width}px`);
  if (!existingWrapper) {
    select.parentElement.insertBefore(wrapper, select);
    wrapper.append(select);
  }

  select.dataset.selectDropdownEnhanced = "true";
  select.hidden = true;
  select.tabIndex = -1;
  trigger.type = "button";
  trigger.className = "select-dropdown-trigger";
  trigger.setAttribute("aria-label", accessibleName);
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", `${id}-options`);
  trigger.setAttribute("aria-required", String(select.required));
  triggerLabel.className = "select-dropdown-label";
  mobileChevron.className = "mobile-select-chevron";
  mobileChevron.innerHTML = mobileIcon("chevron-up", 16);
  menu.id = `${id}-options`;
  menu.className = "select-dropdown-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", accessibleName);
  menu.hidden = true;
  trigger.append(triggerLabel, mobileChevron);
  wrapper.append(trigger, menu);

  const control = {
    id,
    trigger,
    triggerLabel,
    menu,
    setActive(index) {
      activeIndex = index;
      Array.from(menu.children).forEach((item, itemIndex) => {
        item.classList.toggle("is-active", itemIndex === activeIndex);
      });
      if (activeIndex >= 0) trigger.setAttribute("aria-activedescendant", menu.children[activeIndex].id);
      else trigger.removeAttribute("aria-activedescendant");
    },
    close() {
      menu.hidden = true;
      wrapper.classList.remove("is-open");
      trigger.setAttribute("aria-expanded", "false");
      control.setActive(-1);
    },
    choose(index) {
      const option = select.options[index];
      if (!option || option.disabled) return;
      const changed = select.value !== option.value;
      select.value = option.value;
      refreshOptions(select, control);
      trigger.focus();
      if (changed) {
        select.dispatchEvent(new Event("change", { bubbles: true }));
        select.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },
    open() {
      if (!select.options.length) return;
      document.querySelectorAll(".select-dropdown.is-open").forEach((other) => {
        if (other !== wrapper) dropdowns.get(other.querySelector("select"))?.close();
      });
      menu.hidden = false;
      wrapper.classList.add("is-open");
      trigger.setAttribute("aria-expanded", "true");
      control.setActive(-1);
    }
  };
  dropdowns.set(select, control);

  trigger.addEventListener("click", () => {
    if (menu.hidden) control.open();
    else control.close();
  });
  trigger.addEventListener("keydown", (event) => {
    const isOpen = !menu.hidden;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!select.options.length) return;
      if (!isOpen) control.open();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const start = activeIndex < 0 ? select.selectedIndex : activeIndex;
      control.setActive((start + direction + select.options.length) % select.options.length);
    } else if (isOpen && event.key === "Home") {
      event.preventDefault();
      control.setActive(0);
    } else if (isOpen && event.key === "End") {
      event.preventDefault();
      control.setActive(select.options.length - 1);
    } else if (isOpen && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      if (activeIndex >= 0) control.choose(activeIndex);
      else control.close();
    } else if (isOpen && event.key === "Escape") {
      event.preventDefault();
      control.close();
    }
  });
  wrapper.addEventListener("focusout", () => {
    window.setTimeout(() => {
      if (document.activeElement !== document.body && !wrapper.contains(document.activeElement)) control.close();
    }, 0);
  });

  refreshOptions(select, control);
}

function enhanceSelects(root) {
  if (root instanceof HTMLSelectElement) enhanceSelect(root);
  root.querySelectorAll?.("select").forEach(enhanceSelect);
}

export function observeSelectDropdowns(root = document.body) {
  if (observer) return observer;
  enhanceSelects(root);
  root.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".select-dropdown")) {
      document.querySelectorAll(".select-dropdown.is-open").forEach((wrapper) => {
        dropdowns.get(wrapper.querySelector("select"))?.close();
      });
    }
  });
  observer = new MutationObserver((records) => {
    records.forEach((record) => {
      if (record.target instanceof HTMLSelectElement && dropdowns.has(record.target)) {
        refreshOptions(record.target, dropdowns.get(record.target));
      }
      record.addedNodes.forEach((node) => {
        if (node instanceof Element) enhanceSelects(node);
      });
    });
  });
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["required", "disabled"] });
  return observer;
}

export function setSelectDropdownValue(select, value) {
  select.value = value;
  const control = dropdowns.get(select);
  if (control) refreshOptions(select, control);
}

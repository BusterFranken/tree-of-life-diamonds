(() => {
  "use strict";

  const SELECTORS = {
    page: "[data-local-account-page]",
    auth: "[data-account-auth]",
    login: "[data-account-login]",
    email: "[data-account-email]",
    collection: "[data-account-collection]",
    grid: "[data-account-grid]",
    add: "[data-account-add]",
    signout: "[data-account-signout]",
    status: "[data-account-status]",
    demo: "[data-account-demo]",
  };
  const ID_PATTERN = /^[a-z\d]{20,98}$/;
  const FIELD_LABELS = {
    tracrId: "Tracr ID",
    parentId: "Parent diamond ID",
    lifecycleState: "Lifecycle state",
    currentStage: "Current stage",
    assuranceLevel: "Assurance level",
    unlockStatus: "Access",
    snapshotFetchedAt: "Record updated",
    snapshotStatus: "Record status",
    objectiveVerification: "Objective verification",
  };
  const ERROR_MESSAGES = {
    "invalid-email": "Enter a valid email address.",
    "invalid-tracr-id": "Enter a valid Tracr diamond ID.",
    "invalid-link": "This login link is invalid or has expired.",
    "not-found": "We could not find a diamond with that Tracr ID.",
    ambiguous: "More than one diamond matched that ID. Please check the code.",
    "rate-limit-exceeded": "Too many attempts. Please wait and try again.",
    "rate-limited": "Too many attempts. Please wait and try again.",
    unauthenticated: "Your session has expired. Please log in again.",
    "service-unavailable":
      "The service is temporarily unavailable. Please try again.",
    "upstream-unavailable":
      "The service is temporarily unavailable. Please try again.",
  };

  let signedIn = false;
  let mode = "disabled";
  let diamonds = [];
  let sessionGeneration = 0;
  let dialog;
  let dialogOpener;

  const ready =
    document.readyState === "loading"
      ? new Promise((resolve) =>
          document.addEventListener("DOMContentLoaded", resolve, {
            once: true,
          }),
        ).then(initialize)
      : initialize();

  async function initialize() {
    const page = document.querySelector(SELECTORS.page);
    updateNavigation(false);
    if (page) {
      bindPage(page);
      showUrlError();
    }
    await restoreSession();
  }

  function bindPage(page) {
    page
      .querySelector(SELECTORS.login)
      ?.addEventListener("submit", requestLogin);
    page.querySelector(SELECTORS.add)?.addEventListener("click", openAddDialog);
    page.querySelector(SELECTORS.signout)?.addEventListener("click", signOut);
  }

  async function restoreSession() {
    try {
      let result;
      try {
        result = await api("/api/account/session");
      } catch (error) {
        if (error.code !== "unauthenticated") throw error;
        await api("/api/account/refresh", { method: "POST", body: {} });
        result = await api("/api/account/session");
      }
      signedIn = true;
      mode = result.mode ?? "live";
      updateNavigation(true);
      if (!document.querySelector(SELECTORS.page)) return;
      showCollection();
      await loadDiamonds();
    } catch (error) {
      if (error.code !== "unauthenticated") showError(error);
      showLogin();
    }
  }

  async function requestLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = form.querySelector(SELECTORS.email)?.value.trim();
    setBusy(form, true);
    clearStatus();
    try {
      const result = await api("/api/account/magic-link", {
        method: "POST",
        body: { email },
      });
      if (result.demoCallback) {
        const callback = new URL(result.demoCallback, location.origin);
        if (callback.origin !== location.origin)
          throw publicError("service-unavailable");
        window.open(`${callback.pathname}${callback.search}`, "_self");
        return;
      }
      setStatus("Check your email for your secure login link.");
    } catch (error) {
      showError(error);
    } finally {
      setBusy(form, false);
    }
  }

  async function loadDiamonds() {
    const generation = sessionGeneration;
    try {
      const result = await api("/api/account/diamonds");
      if (!signedIn || generation !== sessionGeneration) return;
      diamonds = Array.isArray(result.diamonds) ? result.diamonds : [];
      renderCollection();
    } catch (error) {
      if (error.code === "unauthenticated") return showLogin();
      showError(error);
    }
  }

  function renderCollection() {
    const grid = document.querySelector(SELECTORS.grid);
    const add = grid?.querySelector(SELECTORS.add);
    if (!grid || !add) return;
    grid
      .querySelectorAll("[data-account-card]")
      .forEach((card) => card.remove());
    for (const row of diamonds) grid.insertBefore(renderCard(row), add);
  }

  function renderCard(row) {
    const snapshot = plainObject(row.snapshot) ?? {};
    const tracrId = normalizedId(row.tracrId ?? snapshot.tracrId) ?? "";
    const card = element("article", "account-card");
    card.dataset.accountCard = tracrId;

    const head = element("div", "account-card-head");
    const heading = element("h2", "h3", tracrId || "Diamond record");
    const badge = element(
      "span",
      "account-badge",
      scalar(snapshot.unlockStatus) ?? scalar(row.snapshotStatus) ?? "record",
    );
    head.append(heading, badge);
    card.append(head);

    const details = element("div", "account-details");
    appendSection(
      details,
      "Overview",
      compactEntries({
        parentId: snapshot.parentId,
        lifecycleState: snapshot.lifecycleState,
        currentStage: snapshot.currentStage,
        assuranceLevel: snapshot.assuranceLevel,
        unlockStatus: snapshot.unlockStatus,
        snapshotStatus: row.snapshotStatus,
        snapshotFetchedAt: readableDate(row.snapshotFetchedAt),
      }),
    );
    appendSection(
      details,
      "Polished diamond",
      flattenEntries(snapshot.polished),
    );
    appendSection(details, "Rough diamond", flattenEntries(snapshot.rough));
    appendSection(details, "Provenance", flattenEntries(snapshot.provenance));
    appendSection(details, "Grading", flattenEntries(snapshot.grading));
    appendSection(
      details,
      "Verification",
      flattenEntries(snapshot.objectiveVerification),
    );
    appendSection(
      details,
      "Additional details",
      flattenEntries(snapshot.details),
    );
    card.append(details);

    const history = element("div", "account-history");
    history.hidden = true;
    card.append(history);
    const actions = element("div", "account-actions");
    const historyButton = button("View journey history", "account-text-button");
    historyButton.addEventListener("click", () =>
      toggleHistory(tracrId, history, historyButton),
    );
    actions.append(historyButton);
    appendFiles(actions, snapshot.assets, tracrId);
    const removeButton = button("Remove diamond", "account-text-button");
    removeButton.addEventListener("click", () => removeDiamond(tracrId));
    actions.append(removeButton);
    card.append(actions);
    return card;
  }

  function appendSection(parent, title, values) {
    if (!values.length) return;
    const section = document.createElement("section");
    section.append(element("h3", "", title));
    const list = document.createElement("dl");
    for (const [key, value] of values) {
      list.append(
        element("dt", "", label(key)),
        element("dd", "", display(value)),
      );
    }
    section.append(list);
    parent.append(section);
  }

  function appendFiles(parent, assets, tracrId) {
    if (!Array.isArray(assets)) return;
    for (const asset of assets) {
      const record = plainObject(asset);
      const hash = scalar(record?.hash);
      if (!hash) continue;
      const link = element(
        "a",
        "account-text-button",
        scalar(record.name) ?? "Open document",
      );
      link.href = `/api/account/diamonds/${encodeURIComponent(tracrId)}/files/${encodeURIComponent(hash)}`;
      link.target = "_blank";
      link.rel = "noopener";
      parent.append(link);
    }
  }

  async function toggleHistory(tracrId, container, control) {
    if (!container.hidden) {
      container.hidden = true;
      control.textContent = "View journey history";
      return;
    }
    control.disabled = true;
    try {
      const result = await api(
        `/api/account/diamonds/${encodeURIComponent(tracrId)}/history`,
      );
      container.replaceChildren();
      const history = Array.isArray(result.history) ? result.history : [];
      if (!history.length) {
        container.append(
          element("p", "", "No additional journey events are available."),
        );
      } else {
        const list = document.createElement("ol");
        for (const item of history) {
          const values = flattenEntries(item);
          const text = values
            .map(([key, value]) => `${label(key)}: ${display(value)}`)
            .join(" · ");
          list.append(element("li", "", text));
        }
        container.append(list);
      }
      container.hidden = false;
      control.textContent = "Hide journey history";
    } catch (error) {
      showError(error);
    } finally {
      control.disabled = false;
    }
  }

  function openAddDialog(event) {
    dialogOpener = event.currentTarget;
    const backdrop = element("div", "account-dialog-backdrop");
    backdrop.dataset.accountDialogBackdrop = "true";
    const panel = element("div", "account-dialog");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "account-dialog-title");
    const title = element("h2", "h3", "Add a diamond");
    title.id = "account-dialog-title";
    const description = element(
      "p",
      "",
      "Enter the Tracr ID supplied with the natural diamond. Saving a Tracr ID does not prove ownership.",
    );
    const form = document.createElement("form");
    const labelNode = element("label", "form-field-label", "Tracr ID");
    labelNode.htmlFor = "account-tracr-id";
    const input = document.createElement("input");
    input.id = "account-tracr-id";
    input.name = "tracrId";
    input.className = "form-input w-input";
    input.autocomplete = "off";
    input.required = true;
    input.minLength = 20;
    input.maxLength = 98;
    const actions = element("div", "account-dialog-actions");
    const submit = button("Add to My Diamonds", "button w-button", "submit");
    const cancel = button("Cancel", "secundary-button w-button");
    cancel.addEventListener("click", closeDialog);
    actions.append(submit, cancel);
    form.append(labelNode, input, actions);
    form.addEventListener("submit", addDiamond);
    panel.append(title, description, form);
    backdrop.append(panel);
    backdrop.addEventListener("mousedown", (mouseEvent) => {
      if (mouseEvent.target === backdrop) closeDialog();
    });
    backdrop.addEventListener("keydown", trapDialogFocus);
    document.addEventListener("focusin", containDialogFocus);
    document.body.append(backdrop);
    document.body.style.overflow = "hidden";
    dialog = backdrop;
    input.focus();
  }

  async function addDiamond(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = form.elements.tracrId;
    const tracrId = normalizedId(input.value);
    if (!tracrId) {
      setStatus(ERROR_MESSAGES["invalid-tracr-id"]);
      input.focus();
      return;
    }
    setBusy(form, true);
    clearStatus();
    try {
      const result = await api("/api/account/diamonds", {
        method: "POST",
        body: { tracrId },
      });
      if (!diamonds.some((row) => row.tracrId === result.diamond?.tracrId)) {
        diamonds.push(result.diamond);
      }
      renderCollection();
      closeDialog();
      setStatus(
        result.duplicate
          ? "This diamond is already in My Diamonds."
          : "Diamond added to My Diamonds.",
      );
    } catch (error) {
      showError(error);
    } finally {
      setBusy(form, false);
    }
  }

  async function removeDiamond(tracrId) {
    if (!window.confirm("Remove this diamond from My Diamonds?")) return;
    clearStatus();
    try {
      await api(`/api/account/diamonds/${encodeURIComponent(tracrId)}`, {
        method: "DELETE",
        body: {},
      });
      diamonds = diamonds.filter((row) => row.tracrId !== tracrId);
      renderCollection();
      setStatus("Diamond removed from My Diamonds.");
    } catch (error) {
      showError(error);
    }
  }

  async function signOut() {
    try {
      await api("/api/account/logout", { method: "POST", body: {} });
    } catch (error) {
      showError(error);
      return;
    }
    signedIn = false;
    sessionGeneration += 1;
    diamonds = [];
    renderCollection();
    updateNavigation(false);
    showLogin();
    clearStatus();
  }

  function showLogin() {
    signedIn = false;
    sessionGeneration += 1;
    diamonds = [];
    renderCollection();
    if (dialog) closeDialog();
    document.querySelector(SELECTORS.auth)?.removeAttribute("hidden");
    document.querySelector(SELECTORS.collection)?.setAttribute("hidden", "");
    document.querySelector(SELECTORS.demo)?.setAttribute("hidden", "");
    updateNavigation(false);
  }

  function showCollection() {
    document.querySelector(SELECTORS.auth)?.setAttribute("hidden", "");
    document.querySelector(SELECTORS.collection)?.removeAttribute("hidden");
    const notice = document.querySelector(SELECTORS.demo);
    if (notice) notice.hidden = mode !== "demo";
  }

  function updateNavigation(authenticated) {
    for (const nav of document.querySelectorAll("[data-local-account-nav]")) {
      nav.setAttribute("aria-label", authenticated ? "My Diamonds" : "Login");
      const text = nav.querySelector("[data-account-nav-label]");
      if (text) text.textContent = authenticated ? "My Diamonds" : "Login";
    }
  }

  async function api(path, { method = "GET", body } = {}) {
    let response;
    try {
      response = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw publicError("service-unavailable");
    }
    let result = {};
    try {
      result = await response.json();
    } catch {
      throw publicError("service-unavailable");
    }
    if (!response.ok || result?.ok !== true) {
      const code =
        typeof result?.code === "string" ? result.code : "service-unavailable";
      if (code === "unauthenticated" && signedIn) showLogin();
      throw publicError(code);
    }
    return result;
  }

  function showUrlError() {
    const value = new URLSearchParams(location.search).get("error");
    if (value)
      setStatus(ERROR_MESSAGES[value] ?? ERROR_MESSAGES["service-unavailable"]);
  }

  function showError(error) {
    setStatus(
      ERROR_MESSAGES[error?.code] ?? ERROR_MESSAGES["service-unavailable"],
    );
  }

  function setStatus(message) {
    const node = document.querySelector(SELECTORS.status);
    if (node) node.textContent = message;
  }

  function clearStatus() {
    setStatus("");
  }

  function closeDialog() {
    if (!dialog) return;
    dialog.remove();
    dialog = undefined;
    document.removeEventListener("focusin", containDialogFocus);
    document.body.style.overflow = "";
    dialogOpener?.focus();
  }

  function trapDialogFocus(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeDialog();
      return;
    }
    if (event.key !== "Tab") return;
    const controls = [
      ...event.currentTarget.querySelectorAll("button,input,a[href]"),
    ].filter((node) => !node.disabled && !node.hidden);
    if (!controls.length) return;
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function containDialogFocus(event) {
    if (!dialog || dialog.contains(event.target)) return;
    const first = dialog.querySelector("input,button,a[href]");
    first?.focus();
  }

  function setBusy(container, busy) {
    for (const control of container.querySelectorAll("button,input"))
      control.disabled = busy;
  }

  function normalizedId(value) {
    if (typeof value !== "string") return undefined;
    const normalized = value.trim().toLowerCase();
    return ID_PATTERN.test(normalized) ? normalized : undefined;
  }

  function compactEntries(record) {
    return Object.entries(record).filter(([, value]) => hasDisplayValue(value));
  }

  function flattenEntries(value, prefix = "", depth = 0) {
    if (!hasDisplayValue(value) || depth > 5) return [];
    if (Array.isArray(value)) {
      return value
        .slice(0, 20)
        .flatMap((item, index) =>
          flattenEntries(
            item,
            prefix ? `${prefix} ${index + 1}` : `Item ${index + 1}`,
            depth + 1,
          ),
        );
    }
    const record = plainObject(value);
    if (record) {
      return Object.entries(record)
        .slice(0, 100)
        .flatMap(([key, item]) =>
          flattenEntries(item, prefix ? `${prefix} · ${key}` : key, depth + 1),
        );
    }
    return [[prefix || "Value", value]];
  }

  function hasDisplayValue(value) {
    if (value === null || value === undefined || value === "") return false;
    if (Array.isArray(value)) return value.length > 0;
    const record = plainObject(value);
    return record ? Object.keys(record).length > 0 : true;
  }

  function display(value) {
    if (typeof value === "boolean") return value ? "Yes" : "No";
    return String(value);
  }

  function scalar(value) {
    return ["string", "number", "boolean"].includes(typeof value)
      ? display(value)
      : undefined;
  }

  function label(key) {
    if (FIELD_LABELS[key]) return FIELD_LABELS[key];
    return String(key)
      .replace(/[_.-]+/g, " ")
      .replace(/([a-z\d])([A-Z])/g, "$1 $2")
      .replace(/^./, (letter) => letter.toUpperCase());
  }

  function readableDate(value) {
    if (typeof value !== "string" || !value) return undefined;
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString();
  }

  function plainObject(value) {
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : undefined;
  }

  function element(tag, className = "", text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function button(text, className, type = "button") {
    const node = element("button", className, text);
    node.type = type;
    return node;
  }

  function publicError(code) {
    const error = new Error("Account request failed");
    error.code = code;
    return error;
  }

  window.TreeOfLifeAccount = Object.freeze({
    ready,
    get signedIn() {
      return signedIn;
    },
  });
})();

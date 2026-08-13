(function localCommerceBootstrap() {
  "use strict";

  var STORAGE_KEY = "tree-of-life-cart-v1";
  var SELECTORS = {
    addForm: 'form[data-node-type="commerce-add-to-cart-form"]',
    addButton: '[data-node-type="commerce-add-to-cart-button"]',
    option: 'select[data-node-type="commerce-add-to-cart-option-select"]',
    addQuantity: '[name="commerce-add-to-cart-quantity-input"]',
    opener: '#open-cart[data-node-type="commerce-cart-open-link"]',
    count: ".w-commerce-commercecartopenlinkcount.cart-quantity",
    layer: '[data-node-type="commerce-cart-container-wrapper"]',
    dialog: '[data-node-type="commerce-cart-container"]',
    close: '[data-node-type="commerce-cart-close-link"]',
    form: 'form[data-node-type="commerce-cart-form"]',
    list: ".cart-list.w-commerce-commercecartlist",
    empty: ".w-commerce-commercecartemptystate",
    checkout: '[data-node-type="cart-checkout-button"]',
  };
  var nativeFetch = window.fetch.bind(window);
  var catalog = [];
  var productsBySku = new Map();
  var productsBySlug = new Map();
  var cart = [];
  var cartElements = null;
  var quotationElements = null;
  var quotationBusy = false;
  var templateMarkup = "";
  var restoreFocusTo = null;
  var ringChooser = null;
  var ringChooserTrigger = null;
  var ringChooserWanted = false;
  var ringTrack = null;
  var ringCards = [];
  var ringIndex = 0;
  var ringPrevious = null;
  var ringNext = null;
  var cartOpenWanted = false;
  var pendingRender = 0;

  window.fetch = function localCommerceFetch(input, init) {
    var requestUrl = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
      window.location.href,
    );
    var method = String(
      (init && init.method) ||
        (typeof Request !== "undefined" && input instanceof Request
          ? input.method
          : "GET"),
    ).toUpperCase();
    if (
      method === "POST" &&
      requestUrl.origin === window.location.origin &&
      requestUrl.pathname === "/.wf_graphql/csrf" &&
      requestUrl.search === "" &&
      requestUrl.hash === ""
    ) {
      return Promise.resolve(
        new Response(JSON.stringify({ token: "local-mirror" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }
    return nativeFetch(input, init);
  };

  var catalogPromise = nativeFetch("/local-commerce/catalog.json").then(
    function parseCatalog(response) {
      if (!response.ok) throw new Error("Local commerce catalogue unavailable");
      return response.json();
    },
  );
  var domPromise = new Promise(function domReady(resolve) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", resolve, { once: true });
    } else {
      resolve();
    }
  });

  var ready = Promise.all([catalogPromise, domPromise]).then(
    function initialize(values) {
      catalog = Array.isArray(values[0].products) ? values[0].products : [];
      productsBySku = new Map(
        catalog.map(function indexSku(product) {
          return [product.skuId, product];
        }),
      );
      productsBySlug = new Map(
        catalog.map(function indexSlug(product) {
          return [product.slug, product];
        }),
      );
      cart = normalizeCart(readStoredCart());
      persistCart();
      initializeRingChooser();
      initializeCartDom();
      initializeQuotationDom();
      renderCart();
    },
  );

  document.addEventListener("click", interceptClick, true);
  document.addEventListener("submit", interceptSubmit, true);
  document.addEventListener("input", interceptQuantityInput, true);
  document.addEventListener("change", interceptQuantityChange, true);
  document.addEventListener("blur", interceptQuantityBlur, true);
  document.addEventListener("keydown", interceptKeydown, true);
  document.addEventListener("focusin", interceptFocusIn, true);

  window.TreeOfLifeLocalCommerce = {
    ready: ready,
    readCart: readCart,
    clearCart: clearCart,
  };

  function interceptClick(event) {
    var target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    var ringOpener = target.closest("#add-storage");
    if (ringOpener) {
      ringChooserTrigger = ringOpener;
      ringChooserWanted = true;
      void ready.then(function activateAfterReady() {
        window.setTimeout(function activateAfterCapturedInteraction() {
          activateRingChooser();
        }, 0);
      });
      return;
    }

    var ringClose = target.closest(".popup-close, .popup-background");
    if (ringClose && ringClose.closest(".popup-wrapper")) {
      stopCapturedEvent(event);
      closeRingChooser(ringClose, true);
      return;
    }

    var addButton = target.closest(SELECTORS.addButton);
    if (addButton) {
      var addForm = addButton.closest(SELECTORS.addForm);
      if (addForm) {
        stopCapturedEvent(event);
        void ready.then(function addAfterReady() {
          addFromForm(addForm);
        });
        return;
      }
    }

    var quotation = target.closest('a[href="/request-for-quotation"]');
    if (quotation && cartElements && cartElements.dialog.contains(quotation)) {
      stopCapturedEvent(event);
      closeCart();
      window.location.href = new URL(
        "/request-for-quotation",
        window.location.href,
      ).href;
      return;
    }

    var remove = target.closest('[data-wf-cart-action="remove-item"]');
    if (remove && remove.closest(SELECTORS.list)) {
      stopCapturedEvent(event);
      removeLine(remove.dataset.localCartKey || "");
      return;
    }

    var opener = target.closest(SELECTORS.opener);
    if (opener) {
      stopCapturedEvent(event);
      void ready.then(function openAfterReady() {
        openCart(opener);
      });
      return;
    }

    var close = target.closest(SELECTORS.close);
    if (close) {
      stopCapturedEvent(event);
      closeCart();
      return;
    }

    if (cartElements && target === cartElements.layer) {
      stopCapturedEvent(event);
      closeCart();
    }
  }

  function interceptSubmit(event) {
    var form = event.target instanceof Element ? event.target : null;
    if (!form) return;
    if (form.matches(SELECTORS.addForm)) {
      stopCapturedEvent(event);
      void ready.then(function addSubmittedForm() {
        addFromForm(form);
      });
      return;
    }
    if (form.matches("#quotation-form")) {
      stopCapturedEvent(event);
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      void ready.then(function submitReadyQuotation() {
        submitQuotation(form);
      });
    }
  }

  function interceptQuantityInput(event) {
    var input = event.target;
    if (
      !(input instanceof HTMLInputElement) ||
      !input.matches('[data-wf-cart-action="update-item-quantity"]') ||
      !input.closest(SELECTORS.list)
    ) {
      return;
    }
    event.stopImmediatePropagation();
    if (input.value === "") return;
    updateQuantity(input, input.value);
  }

  function interceptQuantityBlur(event) {
    var input = event.target;
    if (
      !(input instanceof HTMLInputElement) ||
      !input.matches('[data-wf-cart-action="update-item-quantity"]') ||
      !input.closest(SELECTORS.list)
    ) {
      return;
    }
    event.stopImmediatePropagation();
    commitQuantity(input);
    queueCartRender();
  }

  function interceptQuantityChange(event) {
    var input = event.target;
    if (
      !(input instanceof HTMLInputElement) ||
      !input.matches('[data-wf-cart-action="update-item-quantity"]') ||
      !input.closest(SELECTORS.list)
    ) {
      return;
    }
    event.stopImmediatePropagation();
    commitQuantity(input);
    queueCartRender();
  }

  function interceptFocusIn(event) {
    if (
      isRingChooserOpen() &&
      ringChooser &&
      !ringChooser.contains(event.target)
    ) {
      focusFirstRingChooserControl();
      return;
    }
    if (
      !cartElements ||
      cartElements.layer.getAttribute("aria-hidden") !== "false" ||
      cartElements.dialog.contains(event.target)
    ) {
      return;
    }
    focusFirstCartControl();
  }

  function interceptKeydown(event) {
    if (isRingChooserOpen()) {
      if (event.key === "Escape") {
        stopCapturedEvent(event);
        var close = ringChooser.querySelector(".popup-close");
        if (close instanceof HTMLElement) close.click();
        else closeRingChooser(ringChooser, true);
        return;
      }
      if (event.key === "Tab") trapRingChooserFocus(event);
      return;
    }
    if (
      !cartElements ||
      cartElements.layer.getAttribute("aria-hidden") !== "false"
    ) {
      return;
    }
    if (event.key === "Escape") {
      stopCapturedEvent(event);
      closeCart();
      return;
    }
    if (event.key !== "Tab") return;

    var focusable = Array.from(
      cartElements.dialog.querySelectorAll(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(function visible(element) {
      return (
        element.getClientRects().length > 0 && !element.hasAttribute("disabled")
      );
    });
    if (focusable.length === 0) {
      event.preventDefault();
      cartElements.dialog.focus();
      return;
    }
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function stopCapturedEvent(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function addFromForm(form) {
    var product = productsBySku.get(form.dataset.commerceSkuId || "");
    if (!product) return;

    var selectedSize;
    var option = form.querySelector(SELECTORS.option);
    if (product.sizes.length > 0) {
      selectedSize =
        option && option.selectedOptions[0]
          ? option.selectedOptions[0].textContent.trim()
          : "";
      if (!product.sizes.includes(selectedSize)) {
        showAddError(form, "Please select a size.");
        return;
      }
    }
    hideAddError(form);

    var quantityInput = form.querySelector(SELECTORS.addQuantity);
    var quantity = clampQuantity(quantityInput ? quantityInput.value : 1);
    var key = lineKey(product.slug, selectedSize);
    var existing = cart.find(function matchingLine(line) {
      return lineKey(line.slug, line.size) === key;
    });
    if (existing) {
      existing.quantity = clampQuantity(existing.quantity + quantity);
    } else {
      var line = { slug: product.slug, quantity: quantity };
      if (selectedSize) line.size = selectedSize;
      cart.push(line);
    }
    persistCart();
    renderCart();
    var chooserOpener = form.closest(".popup-wrapper")
      ? ringChooserTrigger
      : null;
    closeRingChooser(form, false);
    openCart(chooserOpener || form.querySelector(SELECTORS.addButton));
  }

  function initializeRingChooser() {
    ringChooser = document.querySelector(".popup-wrapper");
    if (!ringChooser) return;
    ringChooser.setAttribute("role", "dialog");
    ringChooser.setAttribute("aria-modal", "true");
    ringChooser.setAttribute("aria-label", "Choose a ring");
    ringChooser.setAttribute("aria-hidden", "true");
    ringChooser.style.overflowY = "auto";
    var close = ringChooser.querySelector(".popup-close");
    if (close) {
      close.setAttribute("role", "button");
      close.setAttribute("aria-label", "Close ring chooser");
      close.setAttribute("tabindex", "0");
    }
    ringChooser.addEventListener("keydown", function activateRoleButton(event) {
      if (
        (event.key === " " || event.key === "Enter") &&
        event.target instanceof Element &&
        event.target.closest(".popup-close")
      ) {
        stopCapturedEvent(event);
        closeRingChooser(event.target, true);
      }
    });
    ringTrack = ringChooser.querySelector(".slider-wrapper");
    if (ringTrack) {
      ringTrack.style.overflowX = "auto";
      ringTrack.style.overflowY = "hidden";
      ringTrack.style.webkitOverflowScrolling = "touch";
      ringCards = Array.from(
        ringChooser.querySelectorAll(".swiper-slide.is-slider-main"),
      );
      ringTrack.addEventListener("scroll", updateRingNavigation);
      installRingNavigation();
    }
  }

  function installRingNavigation() {
    if (!ringChooser || !ringTrack) return;
    var content = ringChooser.querySelector(".popup-content-wrapper");
    if (!content) return;

    ringPrevious = document.createElement("button");
    ringPrevious.type = "button";
    ringPrevious.className = "slider-button-left";
    ringPrevious.setAttribute("aria-label", "Previous rings");
    ringPrevious.style.position = "absolute";
    ringPrevious.style.left = "0.75rem";
    ringPrevious.style.top = "50%";
    ringPrevious.style.zIndex = "3";
    ringPrevious.style.border = "0";
    ringPrevious.style.backgroundColor = "var(--main-accent)";
    ringPrevious.style.transform = "translateY(-50%)";

    ringNext = document.createElement("button");
    ringNext.type = "button";
    ringNext.className = "slider-button-right";
    ringNext.setAttribute("aria-label", "Next rings");
    ringNext.style.position = "absolute";
    ringNext.style.right = "0.75rem";
    ringNext.style.top = "50%";
    ringNext.style.zIndex = "3";
    ringNext.style.border = "0";
    ringNext.style.backgroundColor = "var(--main-accent)";
    ringNext.style.transform = "translateY(-50%)";

    ringPrevious.addEventListener("click", function showPreviousRings() {
      scrollRingTrack(-1);
    });
    ringNext.addEventListener("click", function showNextRings() {
      scrollRingTrack(1);
    });
    content.append(ringPrevious, ringNext);
    updateRingNavigation();
  }

  function scrollRingTrack(direction) {
    if (!ringTrack || ringCards.length === 0) return;
    normalizeRingLayout();
    ringIndex = Math.min(
      ringCards.length - 1,
      Math.max(0, ringIndex + direction),
    );
    var firstOffset = ringCards[0].offsetLeft;
    var maximum = Math.max(0, ringTrack.scrollWidth - ringTrack.clientWidth);
    ringTrack.scrollLeft = Math.min(
      maximum,
      Math.max(0, ringCards[ringIndex].offsetLeft - firstOffset),
    );
    updateRingNavigation(true);
  }

  function normalizeRingLayout() {
    if (!ringTrack || ringCards.length === 0) return;
    if (!window.matchMedia("(max-width: 767px)").matches) return;
    var cardWidth = ringTrack.clientWidth;
    if (cardWidth <= 0) return;
    var wrapper = ringTrack.querySelector(".swiper-wrapper.is-slider-main");
    if (wrapper) {
      wrapper.style.setProperty("width", "auto", "important");
      wrapper.style.setProperty("transform", "none", "important");
    }
    ringCards.forEach(function normalizeRingCard(card) {
      var width = `${cardWidth}px`;
      card.style.setProperty("width", width, "important");
      card.style.setProperty("min-width", width, "important");
      card.style.setProperty("max-width", width, "important");
      card.style.setProperty("flex", `0 0 ${width}`, "important");
    });
  }

  function updateRingNavigation(keepIndex) {
    if (!ringTrack || !ringPrevious || !ringNext) return;
    if (!keepIndex && ringCards.length > 0) {
      var firstOffset = ringCards[0].offsetLeft;
      var position = ringTrack.scrollLeft;
      var closestDistance = Infinity;
      ringCards.forEach(function locateVisibleRing(card, index) {
        var distance = Math.abs(card.offsetLeft - firstOffset - position);
        if (distance < closestDistance) {
          closestDistance = distance;
          ringIndex = index;
        }
      });
    }
    ringPrevious.disabled = ringIndex <= 0;
    ringNext.disabled = ringIndex >= ringCards.length - 1;
    ringPrevious.style.opacity = ringPrevious.disabled ? "0.35" : "1";
    ringNext.style.opacity = ringNext.disabled ? "0.35" : "1";
  }

  function activateRingChooser() {
    if (!ringChooser || !ringChooserWanted) return;
    ringChooser.style.display = "block";
    ringChooser.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    normalizeRingLayout();
    ringIndex = 0;
    if (ringTrack) ringTrack.scrollLeft = 0;
    updateRingNavigation();
    focusFirstRingChooserControl();
  }

  function closeRingChooser(source, restoreTrigger) {
    var chooser = source ? source.closest(".popup-wrapper") : ringChooser;
    if (!chooser) return;
    ringChooserWanted = false;
    chooser.style.display = "none";
    chooser.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    if (
      restoreTrigger &&
      ringChooserTrigger &&
      ringChooserTrigger.isConnected
    ) {
      ringChooserTrigger.focus();
    }
  }

  function isRingChooserOpen() {
    return ringChooser && ringChooser.getAttribute("aria-hidden") === "false";
  }

  function ringChooserControls() {
    if (!ringChooser) return [];
    return Array.from(
      ringChooser.querySelectorAll(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(function visible(element) {
      return (
        element.getClientRects().length > 0 && !element.hasAttribute("disabled")
      );
    });
  }

  function focusFirstRingChooserControl() {
    var controls = ringChooserControls();
    if (controls[0] instanceof HTMLElement) controls[0].focus();
    else if (ringChooser) ringChooser.focus();
  }

  function trapRingChooserFocus(event) {
    var controls = ringChooserControls();
    if (controls.length === 0) {
      event.preventDefault();
      focusFirstRingChooserControl();
      return;
    }
    var first = controls[0];
    var last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function showAddError(form, message) {
    var container = form.parentElement
      ? form.parentElement.querySelector(
          ':scope > [data-node-type="commerce-add-to-cart-error"]',
        )
      : null;
    if (!container) return;
    var messageNode = container.querySelector(
      '[data-node-type="commerce-add-to-cart-error"]',
    );
    if (messageNode) messageNode.textContent = message;
    container.style.display = "block";
    container.focus();
  }

  function hideAddError(form) {
    var container = form.parentElement
      ? form.parentElement.querySelector(
          ':scope > [data-node-type="commerce-add-to-cart-error"]',
        )
      : null;
    if (container) container.style.display = "none";
  }

  function initializeCartDom() {
    var layer = document.querySelector(SELECTORS.layer);
    var dialog = document.querySelector(SELECTORS.dialog);
    var form = document.querySelector(SELECTORS.form);
    var list = document.querySelector(SELECTORS.list);
    var empty = document.querySelector(SELECTORS.empty);
    var count = document.querySelector(SELECTORS.count);
    var error = layer
      ? layer.querySelector('[data-node-type="commerce-cart-error"]')
      : null;
    if (!layer || !dialog || !form || !list || !empty || !count) return;

    var template = form.querySelector(
      ':scope > script[type="text/x-wf-template"]',
    );
    if (template) {
      try {
        templateMarkup = decodeURIComponent(template.textContent.trim());
      } catch {
        templateMarkup = "";
      }
    }
    cartElements = {
      layer: layer,
      dialog: dialog,
      form: form,
      list: list,
      empty: empty,
      count: count,
      error: error,
    };
    layer.style.display = "none";
    layer.setAttribute("aria-hidden", "true");
    new MutationObserver(restoreOwnedCartState).observe(layer, {
      attributes: true,
      attributeFilter: ["style", "aria-hidden"],
    });
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Your Cart");
    dialog.setAttribute("tabindex", "-1");
    var close = dialog.querySelector(SELECTORS.close);
    if (close) close.setAttribute("tabindex", "0");
    normalizeQuotationLinks();
  }

  function initializeQuotationDom() {
    if (window.location.pathname !== "/request-for-quotation") return;
    var form = document.querySelector("#quotation-form");
    var summary = document.querySelector("#cart-summary");
    if (!form || !summary) return;
    var wrapper = form.parentElement;
    var done = wrapper ? wrapper.querySelector(":scope > .w-form-done") : null;
    var fail = wrapper ? wrapper.querySelector(":scope > .w-form-fail") : null;
    var submit = form.querySelector('[type="submit"]');
    var products = form.querySelector("#products");
    var website = form.querySelector('[name="website"]');
    if (!website) {
      website = document.createElement("input");
      website.type = "text";
      website.name = "website";
      website.value = "";
      website.hidden = true;
      website.tabIndex = -1;
      website.autocomplete = "off";
      website.setAttribute("aria-hidden", "true");
      form.appendChild(website);
    }
    if (products) {
      products.readOnly = true;
      products.name = "";
      products.tabIndex = -1;
      products.setAttribute("aria-label", "Selected products summary");
    }
    if (submit) submit.value = "Request quotation";
    if (done) done.style.display = "none";
    if (fail) fail.style.display = "none";
    quotationElements = {
      form: form,
      summary: summary,
      products: products,
      website: website,
      submit: submit,
      done: done,
      fail: fail,
    };
  }

  function renderCart() {
    if (cartElements) {
      cartElements.list.textContent = "";
      cart.forEach(function renderLine(line) {
        var product = productsBySlug.get(line.slug);
        if (!product) return;
        cartElements.list.appendChild(createCartLine(line, product));
      });
      cartElements.form.style.display = cart.length > 0 ? "" : "none";
      cartElements.empty.style.display = cart.length > 0 ? "none" : "";
      if (cartElements.error) cartElements.error.style.display = "none";
      updateSummary();
      normalizeQuotationLinks();
    }
    renderQuotation();
  }

  function renderQuotation() {
    if (!quotationElements) return;
    quotationElements.summary.textContent = "";
    if (cart.length === 0) {
      var empty = document.createElement("p");
      empty.className = "text-size-medium";
      empty.textContent =
        "Your cart is empty. Choose a diamond or ring before requesting a quotation.";
      var collectionLink = document.createElement("a");
      collectionLink.href = "/diamonds";
      collectionLink.className = "secundary-button w-button";
      collectionLink.textContent = "View collection";
      quotationElements.summary.append(empty, collectionLink);
      quotationElements.form.style.display = "none";
      if (quotationElements.products) quotationElements.products.value = "";
      return;
    }

    var accessibleLines = [];
    var total = 0;
    cart.forEach(function renderQuotationLine(line) {
      var product = productsBySlug.get(line.slug);
      if (!product) return;
      var lineEstimate = product.priceCents * line.quantity;
      total += lineEstimate;
      var item = document.createElement("div");
      item.className = "cart-summary-item";
      item.style.cssText =
        "display:flex;align-items:center;gap:1rem;margin-bottom:2rem;";
      var image = document.createElement("img");
      image.src = product.imagePath;
      image.alt = product.name;
      image.style.cssText = "width:120px;height:auto;border-radius:0px;";
      var details = document.createElement("div");
      var name = document.createElement("strong");
      name.textContent = product.name;
      details.append(name, document.createElement("br"));
      if (line.size) {
        details.append(
          document.createTextNode(`Ring size: ${line.size}`),
          document.createElement("br"),
        );
      }
      details.append(
        document.createTextNode(`Quantity: ${line.quantity}`),
        document.createElement("br"),
        document.createTextNode(`Listed unit price: ${product.priceLabel}`),
        document.createElement("br"),
        document.createTextNode(`Line estimate: ${formatEuro(lineEstimate)}`),
      );
      item.append(image, details);
      quotationElements.summary.appendChild(item);
      accessibleLines.push(
        `${product.name}${line.size ? `, ring size ${line.size}` : ""}; quantity ${line.quantity}; listed unit price ${product.priceLabel}; line estimate ${formatEuro(lineEstimate)}`,
      );
    });

    var estimate = document.createElement("p");
    estimate.className = "text-size-medium";
    var estimateLabel = document.createElement("strong");
    estimateLabel.textContent = `Estimated total: ${formatEuro(total)}`;
    estimate.appendChild(estimateLabel);
    var disclaimer = document.createElement("p");
    disclaimer.className = "text-size-medium";
    disclaimer.textContent =
      "This is a quotation request, not an order or payment. Final pricing will be confirmed by one of our diamond experts.";
    quotationElements.summary.append(estimate, disclaimer);
    quotationElements.form.style.display = "";
    if (quotationElements.products) {
      quotationElements.products.value = `${accessibleLines.join("\n")}\nEstimated total: ${formatEuro(total)}`;
    }
  }

  async function submitQuotation(form) {
    if (quotationBusy || !quotationElements || cart.length === 0) return;
    quotationBusy = true;
    var submit = quotationElements.submit;
    var originalLabel = submit ? submit.value : "Request quotation";
    if (submit) {
      submit.disabled = true;
      submit.value = submit.dataset.wait || "Please wait...";
    }
    if (quotationElements.fail) quotationElements.fail.style.display = "none";

    try {
      var response = await nativeFetch("/api/quotation", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customer: {
            firstName: form.querySelector("#First-Name").value,
            email: form.querySelector("#Email").value,
            phone: form.querySelector("#Phone-number").value,
            residence: form.querySelector("#Place-of-Residence").value,
            message: form.querySelector("#Message").value,
          },
          lines: readCart(),
          website: quotationElements.website.value,
        }),
      });
      var result = await response.json();
      if (response.status !== 202 || !result || result.ok !== true) {
        throw new Error("Quotation request was not accepted");
      }
      clearCart();
      showQuotationSuccess();
    } catch {
      showQuotationFailure();
      if (submit) {
        submit.disabled = false;
        submit.value = originalLabel;
      }
    } finally {
      quotationBusy = false;
    }
  }

  function showQuotationSuccess() {
    if (!quotationElements) return;
    quotationElements.form.style.display = "none";
    if (quotationElements.fail) quotationElements.fail.style.display = "none";
    if (quotationElements.done) {
      quotationElements.done.textContent =
        "Thank you for your request. One of our diamond experts will contact you personally shortly to discuss your selection and prepare your quotation.";
      quotationElements.done.style.display = "block";
      quotationElements.done.focus();
    }
  }

  function showQuotationFailure() {
    if (!quotationElements) return;
    quotationElements.form.style.display = "";
    if (quotationElements.done) quotationElements.done.style.display = "none";
    if (quotationElements.fail) {
      quotationElements.fail.textContent =
        "We could not send your quotation request. Please try again.";
      quotationElements.fail.style.display = "block";
      quotationElements.fail.focus();
    }
  }

  function createCartLine(line, product) {
    var holder = document.createElement("template");
    holder.innerHTML = templateMarkup;
    var element = holder.content.firstElementChild;
    if (!element) throw new Error("Captured cart template is unavailable");
    var key = lineKey(line.slug, line.size);
    element.dataset.localCartKey = key;

    var image = element.querySelector("img");
    if (image) {
      image.src = product.imagePath;
      image.alt = product.name;
      image.classList.remove("w-dyn-bind-empty");
    }

    var titles = Array.from(
      element.querySelectorAll(".w-commerce-commercecartproductname"),
    );
    titles.forEach(function clearTitle(title) {
      title.textContent = "";
      title.classList.add("w-condition-invisible");
    });
    var title =
      titles.find(function matchingKind(candidate) {
        return product.kind === "ring"
          ? candidate.classList.contains("ring-title")
          : candidate.classList.contains("diamond-title");
      }) || titles[0];
    if (title) {
      var productLink = document.createElement("a");
      productLink.href = `/product/${encodeURIComponent(product.slug)}`;
      productLink.textContent = product.name;
      productLink.className = title.className;
      productLink.classList.remove("w-condition-invisible", "w-dyn-bind-empty");
      title.replaceWith(productLink);
    }

    var price = element.querySelector(".cart-price");
    if (price) price.textContent = product.priceLabel;
    var options = element.querySelector(".w-commerce-commercecartoptionlist");
    if (options) {
      options.textContent = "";
      if (line.size) {
        var optionLine = document.createElement("li");
        var name = document.createElement("span");
        var separator = document.createElement("span");
        var value = document.createElement("span");
        name.textContent = "Size";
        separator.textContent = ": ";
        value.textContent = line.size;
        optionLine.append(name, separator, value);
        options.appendChild(optionLine);
      }
    }

    var remove = element.querySelector('[data-wf-cart-action="remove-item"]');
    if (remove) {
      remove.dataset.localCartKey = key;
      remove.dataset.commerceSkuId = product.skuId;
      remove.setAttribute("aria-label", `Remove ${product.name} from cart`);
      remove.addEventListener(
        "click",
        function removeCapturedLine(event) {
          stopCapturedEvent(event);
          removeLine(key);
        },
        true,
      );
    }
    var quantity = element.querySelector(
      '[data-wf-cart-action="update-item-quantity"]',
    );
    if (quantity) {
      quantity.dataset.localCartKey = key;
      quantity.dataset.commerceSkuId = product.skuId;
      quantity.value = String(line.quantity);
      quantity.min = "1";
      quantity.max = "20";
      quantity.setAttribute("aria-label", `Quantity for ${product.name}`);
    }
    return element;
  }

  function updateQuantity(input, value) {
    var line = cart.find(function matchingKey(candidate) {
      return (
        lineKey(candidate.slug, candidate.size) === input.dataset.localCartKey
      );
    });
    if (!line) return;
    line.quantity = clampQuantity(value);
    input.value = String(line.quantity);
    persistCart();
    updateSummary();
  }

  function commitQuantity(input) {
    if (input.value !== "") {
      updateQuantity(input, input.value);
      return;
    }
    var line = cart.find(function matchingKey(candidate) {
      return (
        lineKey(candidate.slug, candidate.size) === input.dataset.localCartKey
      );
    });
    if (line) input.value = String(line.quantity);
  }

  function removeLine(key) {
    cart = cart.filter(function keepOtherLines(line) {
      return lineKey(line.slug, line.size) !== key;
    });
    persistCart();
    renderCart();
  }

  function updateSummary() {
    if (!cartElements) return;
    var itemCount = cart.reduce(function sumQuantity(sum, line) {
      return sum + line.quantity;
    }, 0);
    cartElements.count.textContent = String(itemCount);
    var opener = document.querySelector(SELECTORS.opener);
    if (opener) {
      opener.setAttribute(
        "aria-label",
        itemCount === 0
          ? "Open empty cart"
          : `Open cart with ${itemCount} items`,
      );
    }
    var subtotal = cart.reduce(function sumPrice(sum, line) {
      var product = productsBySlug.get(line.slug);
      return sum + (product ? product.priceCents * line.quantity : 0);
    }, 0);
    var subtotalElement = document.querySelector(
      ".w-commerce-commercecartordervalue",
    );
    if (subtotalElement) subtotalElement.textContent = formatEuro(subtotal);
  }

  function normalizeQuotationLinks() {
    document
      .querySelectorAll(
        `${SELECTORS.checkout}, a[href="/request-for-quotation"]`,
      )
      .forEach(function normalizeLink(link) {
        link.href = "/request-for-quotation";
        link.textContent = "Request quotation";
      });
  }

  function queueCartRender() {
    window.clearTimeout(pendingRender);
    pendingRender = window.setTimeout(function renderCommittedQuantity() {
      pendingRender = 0;
      renderCart();
    }, 0);
  }

  function openCart(opener) {
    if (!cartElements) return;
    cartOpenWanted = true;
    restoreFocusTo =
      opener instanceof HTMLElement
        ? opener
        : document.querySelector(SELECTORS.opener);
    cartElements.layer.style.display = "flex";
    cartElements.layer.setAttribute("aria-hidden", "false");
    if (cartElements.error) cartElements.error.style.display = "none";
    document.body.style.overflow = "hidden";
    focusFirstCartControl();
  }

  function focusFirstCartControl() {
    if (!cartElements) return;
    var close = cartElements.dialog.querySelector(SELECTORS.close);
    if (close instanceof HTMLElement) close.focus();
    else cartElements.dialog.focus();
  }

  function closeCart() {
    if (!cartElements) return;
    cartOpenWanted = false;
    cartElements.layer.style.display = "none";
    cartElements.layer.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    if (restoreFocusTo && restoreFocusTo.isConnected) restoreFocusTo.focus();
  }

  function restoreOwnedCartState() {
    if (!cartElements || !cartOpenWanted) return;
    if (cartElements.layer.style.display !== "flex") {
      cartElements.layer.style.display = "flex";
    }
    if (cartElements.layer.getAttribute("aria-hidden") !== "false") {
      cartElements.layer.setAttribute("aria-hidden", "false");
    }
  }

  function readStoredCart() {
    try {
      var parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function normalizeCart(entries) {
    var normalized = [];
    entries.forEach(function normalizeEntry(entry) {
      if (!entry || typeof entry !== "object") return;
      var slug =
        typeof entry.slug === "string"
          ? entry.slug
          : entry.product && typeof entry.product.slug === "string"
            ? entry.product.slug
            : "";
      var product = productsBySlug.get(slug);
      if (!product) return;
      var size = typeof entry.size === "string" ? entry.size : undefined;
      if (product.sizes.length > 0 && !product.sizes.includes(size)) return;
      if (product.sizes.length === 0) size = undefined;
      if (!isValidStoredQuantity(entry.quantity)) return;
      var quantity = entry.quantity;
      var key = lineKey(slug, size);
      var existing = normalized.find(function matchingEntry(line) {
        return lineKey(line.slug, line.size) === key;
      });
      if (existing)
        existing.quantity = clampQuantity(existing.quantity + quantity);
      else {
        var line = { slug: slug, quantity: quantity };
        if (size) line.size = size;
        normalized.push(line);
      }
    });
    return normalized;
  }

  function persistCart() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
  }

  function readCart() {
    return cart.map(function copyLine(line) {
      var copied = { slug: line.slug, quantity: line.quantity };
      if (line.size) copied.size = line.size;
      return copied;
    });
  }

  function clearCart() {
    cart = [];
    localStorage.removeItem(STORAGE_KEY);
    renderCart();
  }

  function clampQuantity(value) {
    var quantity = Number.parseInt(String(value), 10);
    if (!Number.isFinite(quantity)) return 1;
    return Math.min(20, Math.max(1, quantity));
  }

  function isValidStoredQuantity(value) {
    return Number.isInteger(value) && value >= 1 && value <= 20;
  }

  function lineKey(slug, size) {
    return `${encodeURIComponent(slug)}::${encodeURIComponent(size || "")}`;
  }

  function formatEuro(cents) {
    var euros = Math.floor(cents / 100)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return `€\u00a0${euros},${String(cents % 100).padStart(2, "0")}`;
  }
})();

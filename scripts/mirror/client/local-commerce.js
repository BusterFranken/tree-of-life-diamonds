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
  var templateMarkup = "";
  var restoreFocusTo = null;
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
      initializeCartDom();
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
    if (!form || !form.matches(SELECTORS.addForm)) return;
    stopCapturedEvent(event);
    void ready.then(function addSubmittedForm() {
      addFromForm(form);
    });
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
      !cartElements ||
      cartElements.layer.getAttribute("aria-hidden") !== "false" ||
      cartElements.dialog.contains(event.target)
    ) {
      return;
    }
    focusFirstCartControl();
  }

  function interceptKeydown(event) {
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
    openCart(form.querySelector(SELECTORS.addButton));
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
    };
    layer.style.display = "none";
    layer.setAttribute("aria-hidden", "true");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Your Cart");
    dialog.setAttribute("tabindex", "-1");
    var close = dialog.querySelector(SELECTORS.close);
    if (close) close.setAttribute("tabindex", "0");
    normalizeQuotationLinks();
  }

  function renderCart() {
    if (!cartElements) return;
    cartElements.list.textContent = "";
    cart.forEach(function renderLine(line) {
      var product = productsBySlug.get(line.slug);
      if (!product) return;
      cartElements.list.appendChild(createCartLine(line, product));
    });
    cartElements.form.style.display = cart.length > 0 ? "" : "none";
    cartElements.empty.style.display = cart.length > 0 ? "none" : "";
    updateSummary();
    normalizeQuotationLinks();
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
    restoreFocusTo =
      opener instanceof HTMLElement
        ? opener
        : document.querySelector(SELECTORS.opener);
    cartElements.layer.style.display = "block";
    cartElements.layer.setAttribute("aria-hidden", "false");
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
    cartElements.layer.style.display = "none";
    cartElements.layer.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    if (restoreFocusTo && restoreFocusTo.isConnected) restoreFocusTo.focus();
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
      var quantity = clampQuantity(entry.quantity);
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

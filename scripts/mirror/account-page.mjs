const ACCOUNT_MAIN = `<style data-local-account-style>
.account-page-shell{max-width:76rem;margin:auto}.account-intro{max-width:46rem;margin-bottom:2rem}.account-demo-notice{border:1px solid #c09255;padding:.75rem 1rem;margin:1.5rem 0}.account-auth-card{max-width:34rem;border:1px solid #d7d3cd;padding:2rem}.account-auth-card .form-input{margin:.5rem 0 1rem}.account-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.5rem;align-items:stretch}.account-add-tile,.account-card{min-height:18rem;border:1px solid #c9c4bc;background:#fff;padding:2rem;text-align:left}.account-add-tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;font:300 1.3rem Lato,sans-serif;cursor:pointer}.account-add-tile span:first-child{font:400 3rem "Playfair Display",serif}.account-card h2,.account-dialog h2{font-family:"Playfair Display",serif;font-weight:400}.account-card-head{display:flex;justify-content:space-between;gap:1rem;align-items:flex-start}.account-badge{border:1px solid currentColor;padding:.25rem .55rem;text-transform:uppercase;font-size:.72rem;letter-spacing:.08em}.account-details{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.5rem;margin-top:1.5rem}.account-details section{border-top:1px solid #d7d3cd;padding-top:1rem}.account-details h3{font:400 1.15rem "Playfair Display",serif;margin:0 0 .75rem}.account-details dl{display:grid;grid-template-columns:minmax(7rem,1fr) 2fr;gap:.45rem 1rem;margin:0}.account-details dt{color:#666}.account-details dd{margin:0;overflow-wrap:anywhere}.account-actions{display:flex;gap:1rem;flex-wrap:wrap;margin-top:1.5rem}.account-text-button{border:0;background:none;padding:0;text-decoration:underline;cursor:pointer}.account-dialog-backdrop{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.56);display:flex;align-items:center;justify-content:center;padding:1rem}.account-dialog{width:min(32rem,100%);background:#fff;padding:2rem;box-shadow:0 1.5rem 5rem rgba(0,0,0,.3)}.account-dialog-actions{display:flex;gap:.75rem;margin-top:1rem}.account-status{min-height:1.5rem;margin-top:1rem}.account-history{margin-top:1rem;padding-left:1.25rem}.account-nav-link{display:flex!important;align-items:center;gap:.35rem;white-space:nowrap;text-transform:uppercase;font-family:Lato,sans-serif;font-weight:300;font-size:.82rem}.account-nav-link svg{flex:0 0 auto}.account-signout{margin-top:2rem}.account-file-list{display:flex;gap:.75rem;flex-wrap:wrap;margin:0;padding:0;list-style:none}@media(max-width:767px){.account-grid{grid-template-columns:1fr}.account-details{grid-template-columns:1fr}.account-card,.account-add-tile{min-height:14rem}.account-nav-link span{display:none}.account-nav-link{padding:.5rem}.account-details dl{grid-template-columns:1fr}.account-details dd{margin-bottom:.35rem}}@media(max-width:420px){.account-card,.account-dialog,.account-auth-card{padding:1.25rem}}
</style><section class="about-section-copy" data-local-account-page="true"><div class="padding-global-3"><div class="container-large"><div class="padding-section-large"><div class="account-page-shell"><div class="margin-bottom margin-small"><h1 class="h2" data-account-heading>My Diamonds</h1></div><p class="text-size-medium account-intro">Discover and preserve the documented journeys of the natural diamonds that matter to you.</p><div class="account-demo-notice" data-account-demo hidden>Demo data — not connected to live Tracr records.</div><div data-account-auth><form class="account-auth-card" data-account-login><label class="form-field-label" for="account-email">Email address</label><input class="form-input w-input" data-account-email id="account-email" name="email" type="email" autocomplete="email" required><button class="button w-button" type="submit">Send login link</button><p class="text-size-small">No password is required. We will email you a secure login link.</p></form></div><div data-account-collection hidden><div class="account-grid" data-account-grid><button class="account-add-tile" data-account-add type="button"><span aria-hidden="true">+</span><span>Add another diamond</span></button></div><button class="account-text-button account-signout" data-account-signout type="button">Sign out</button></div><div class="account-status" data-account-status role="status" aria-live="polite"></div></div></div></div></section><header class="seperator-section contact"></header>`;

const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title"]);
const OBSOLETE_QUOTATION_MARKERS = [
  "function renderCartItems()",
  "#quotation-form .selected-products-summary",
  "new MutationObserver",
];

export function renderAccountPage({ shellHtml }) {
  if (typeof shellHtml !== "string") {
    throw new TypeError("Account shell must be HTML");
  }
  const tokens = scanMarkup(shellHtml);
  const mains = tokens.filter(
    (token) =>
      token.name === "main" &&
      !token.closing &&
      attributeTokens(token.tag, "class").includes("main-wrapper"),
  );
  if (mains.length !== 1) throw new Error("Account shell boundaries not found");
  const main = mains[0];
  const mainClose = matchingClose(tokens, main);
  const footer = tokens.find(
    (token) =>
      token.name === "footer" && !token.closing && token.start > main.end,
  );
  if (!footer) throw new Error("Account shell boundaries not found");

  const preservedStart =
    footer.start < mainClose.start ? footer.start : mainClose.start;
  const accountHtml = `${shellHtml.slice(0, main.end)}${ACCOUNT_MAIN}${shellHtml.slice(preservedStart)}`;
  return sanitizeAccountIdentity(accountHtml);
}

function sanitizeAccountIdentity(html) {
  let output = html;
  const removals = scanMarkup(output)
    .filter(
      (token) =>
        token.name === "script" &&
        !token.closing &&
        token.contentEnd !== undefined &&
        OBSOLETE_QUOTATION_MARKERS.every((marker) =>
          output.slice(token.end, token.contentEnd).includes(marker),
        ),
    )
    .map((token) => ({ start: token.start, end: token.elementEnd }));
  output = applySpans(output, removals, () => "");

  const identitySpans = [];
  const tokens = scanMarkup(output);
  const title = tokens.find(
    (token) => token.name === "title" && !token.closing,
  );
  if (title?.contentEnd !== undefined) {
    identitySpans.push({
      start: title.end,
      end: title.contentEnd,
      text: "My Diamonds",
    });
  } else {
    const head = tokens.find(
      (token) => token.name === "head" && !token.closing,
    );
    if (!head) throw new Error("Account shell head not found");
    identitySpans.push({
      start: head.end,
      end: head.end,
      text: "<title>My Diamonds</title>",
    });
  }
  for (const token of tokens) {
    if (token.closing || !/\saria-current\s*=\s*(["'])page\1/i.test(token.tag))
      continue;
    identitySpans.push({
      start: token.start,
      end: token.end,
      text: token.tag.replace(/\saria-current\s*=\s*(["'])page\1/gi, ""),
    });
  }
  return applySpans(output, identitySpans, (span) => span.text);
}

function applySpans(html, spans, replacement) {
  let output = html;
  for (const span of spans.sort((left, right) => right.start - left.start)) {
    output = `${output.slice(0, span.start)}${replacement(span)}${output.slice(span.end)}`;
  }
  return output;
}

function matchingClose(tokens, opening) {
  let depth = 0;
  for (const token of tokens) {
    if (token.start < opening.start || token.name !== opening.name) continue;
    if (!token.closing) depth += 1;
    else depth -= 1;
    if (depth === 0) return token;
  }
  throw new Error(`Unclosed ${opening.name} account shell element`);
}

function attributeTokens(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return match ? match[2].split(/\s+/).filter(Boolean) : [];
}

function scanMarkup(html) {
  const tokens = [];
  let cursor = 0;
  while (cursor < html.length) {
    const start = html.indexOf("<", cursor);
    if (start === -1) break;
    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      cursor = end === -1 ? html.length : end + 3;
      continue;
    }
    const end = tagEnd(html, start);
    if (end === -1) break;
    const tag = html.slice(start, end);
    const match = tag.match(/^<\s*(\/?)\s*([a-z\d:-]+)/i);
    if (!match) {
      cursor = end;
      continue;
    }
    const token = {
      start,
      end,
      tag,
      closing: match[1] === "/",
      name: match[2].toLowerCase(),
    };
    if (!token.closing && RAW_TEXT_ELEMENTS.has(token.name)) {
      const closingStart = html.toLowerCase().indexOf(`</${token.name}`, end);
      if (closingStart === -1)
        throw new Error(`Unclosed ${token.name} element`);
      const elementEnd = tagEnd(html, closingStart);
      if (elementEnd === -1) throw new Error(`Unclosed ${token.name} element`);
      token.contentEnd = closingStart;
      token.elementEnd = elementEnd;
      tokens.push(token);
      cursor = elementEnd;
      continue;
    }
    tokens.push(token);
    if (token.name === "template") {
      const closingStart = html.toLowerCase().indexOf("</template", end);
      if (closingStart === -1) throw new Error("Unclosed template element");
      const elementEnd = tagEnd(html, closingStart);
      if (elementEnd === -1) throw new Error("Unclosed template element");
      cursor = elementEnd;
      continue;
    }
    cursor = end;
  }
  return tokens;
}

function tagEnd(html, start) {
  let quote = null;
  for (let index = start + 1; index < html.length; index += 1) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") quote = character;
    else if (character === ">") return index + 1;
  }
  return -1;
}

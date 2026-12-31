(() => {
  "use strict";

  const PLACEHOLDERS = new Set([
    "not mentioned",
    "not mentioned in the resume",
    "not provided",
    "not available",
    "n/a",
    "na",
    "none",
    "nil",
    "-",
    "—",
  ]);

  const SPECIAL_LABELS = {
    linkedin: "LinkedIn",
    github: "GitHub",
    gitlab: "GitLab",
    email: "Email",
    phone: "Phone",
    url: "URL",
    urls: "URLs",
    portfolio: "Portfolio",
    website: "Website",
    homepage: "Homepage",
    cgpa: "CGPA",
    gpa: "GPA",
    id: "ID",
    sql: "SQL",
    nosql: "NoSQL",
    aws: "AWS",
    gcp: "GCP",
    azure: "Azure",
    ai: "AI",
    ml: "ML",
    api: "API",
    apis: "APIs",
    ui: "UI",
    ux: "UX",
    html: "HTML",
    css: "CSS",
    js: "JS",
    ts: "TS",
    cpp: "C++",
    csharp: "C#",
  };

  const LOWER_WORDS = new Set(["and", "of", "for", "or", "in", "to", "with", "the"]);

  const ICONS = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4.5 4.5L19 7"></path></svg>',
  };

  const SECTIONS = [
    { key: "candidate_overview", title: "Candidate Overview", render: renderOverview },
    { key: "contact_information", title: "Contact Information", render: renderContact },
    { key: "education", title: "Education", render: (value) => renderEntries(value, "education") },
    { key: "technical_skills", title: "Technical Skills", render: renderSkills },
    { key: "work_experience", title: "Work Experience", render: (value) => renderEntries(value, "work") },
    { key: "projects", title: "Projects", render: (value) => renderEntries(value, "projects") },
    { key: "certifications", title: "Certifications", render: (value) => renderEntries(value, "certifications") },
    { key: "key_achievements", title: "Key Achievements", render: renderAchievements },
  ];

  const state = {
    file: null,
    response: null,
    busy: false,
    toastTimer: null,
  };

  const els = {};
  let extensionSet = new Set();
  let maxBytes = 16 * 1024 * 1024;
  let maxMb = 16;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function normalizeKey(key) {
    return String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function labelize(key) {
    const words = String(key)
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    return words
      .map((word, index) => {
        const lower = word.toLowerCase();
        if (SPECIAL_LABELS[lower]) return SPECIAL_LABELS[lower];
        if (index > 0 && LOWER_WORDS.has(lower)) return lower;
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      })
      .join(" ");
  }

  function meaningful(value) {
    if (value === null || value === undefined) return false;
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return false;
      return !PLACEHOLDERS.has(text.toLowerCase());
    }
    if (Array.isArray(value)) return value.some(meaningful);
    if (typeof value === "object") return Object.values(value).some(meaningful);
    return true;
  }

  function asText(value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (Array.isArray(value)) {
      return value.map(asText).filter(meaningful).join(", ");
    }
    if (typeof value === "object") {
      return Object.entries(value)
        .map(([key, item]) => {
          const text = asText(item);
          return text ? `${labelize(key)}: ${text}` : "";
        })
        .filter(Boolean)
        .join("; ");
    }
    return "";
  }

  function toList(value) {
    if (Array.isArray(value)) {
      return value.map(asText).filter(meaningful);
    }
    if (typeof value === "string") {
      const lines = value
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
        .filter(meaningful);
      if (lines.length > 1) return lines;
      return meaningful(value) ? [value.trim()] : [];
    }
    if (meaningful(value)) return [asText(value)];
    return [];
  }

  function toChipItems(value) {
    if (Array.isArray(value)) {
      return value.flatMap((item) => toChipItems(item));
    }
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return [];
      if (text.includes("\n")) return toList(text);
      if (text.includes(",")) {
        return text.split(/\s*,\s*/).map((part) => part.trim()).filter(meaningful);
      }
      return meaningful(text) ? [text] : [];
    }
    if (meaningful(value)) return [asText(value)];
    return [];
  }

  function isVisualExtension(filename) {
    const ext = getExtension(filename);
    return [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"].includes(ext);
  }

  function getExtension(filename) {
    const name = String(filename || "");
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot).toLowerCase() : "";
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function fileTypeLabel(filename) {
    const ext = getExtension(filename).replace(".", "");
    return ext ? ext.toUpperCase() : "FILE";
  }

  function sourceLabel(sourceType) {
    const map = {
      pdf: "PDF",
      docx: "Word document",
      image: "Image",
      text: "Text file",
    };
    return map[String(sourceType || "").toLowerCase()] || "Resume";
  }

  function safeHref(value, allowBare = false) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    if (/^https?:\/\//i.test(text)) {
      if (/\s/.test(text)) return null;
      try {
        const url = new URL(text);
        return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
      } catch {
        return null;
      }
    }
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (/^mailto:/i.test(text)) {
      const address = text.slice(7).trim();
      return emailPattern.test(address) ? `mailto:${address}` : null;
    }
    if (emailPattern.test(text)) return `mailto:${text}`;
    if (/\s/.test(text)) return null;
    const knownHost = /^(?:www\.)?(?:linkedin|github|gitlab|leetcode|kaggle|medium|behance|dribbble|twitter|orcid)\.(?:com|org|net)(?:\/.*)?$/i;
    const bareDomain = /^(?:www\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/.*)?$/i;
    if (knownHost.test(text) || /^www\./i.test(text) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S+$/i.test(text)) {
      return `https://${text.replace(/^\/+/, "")}`;
    }
    if (allowBare && bareDomain.test(text)) {
      return `https://${text.replace(/^\/+/, "")}`;
    }
    return null;
  }

  function isLinkKey(key) {
    return /link|url|site|portfolio|github|linkedin|gitlab|leetcode|kaggle|website|homepage|repo/i.test(String(key));
  }

  function renderChipList(items, extraClass = "", linkify = false) {
    const list = el("div", "chip-list");
    items.forEach((rawItem) => {
      const text = asText(rawItem);
      if (!meaningful(text)) return;
      const href = linkify ? safeHref(text, true) : null;
      const chip = el(href ? "a" : "span", ["chip", extraClass].filter(Boolean).join(" "), text);
      if (href) {
        chip.href = href;
        if (/^https?:/i.test(href)) {
          chip.target = "_blank";
          chip.rel = "noopener noreferrer";
        }
      }
      list.append(chip);
    });
    return list;
  }

  function emptySection() {
    return el("p", "empty-section", "Not mentioned in the resume.");
  }

  function bulletList(items) {
    const list = el("ul", "highlight-list");
    items.forEach((item) => {
      const text = asText(item);
      if (meaningful(text)) list.append(el("li", "", text));
    });
    return list;
  }

  function renderDetailBlock(container, value, preferBullets = false) {
    if (!meaningful(value)) return;
    if (Array.isArray(value)) {
      const items = toList(value);
      if (items.length) container.append(bulletList(items));
      return;
    }
    const text = asText(value);
    if (!text) return;
    if (text.includes("\n")) {
      container.append(bulletList(toList(text)));
      return;
    }
    if (preferBullets) {
      container.append(bulletList([text]));
    } else {
      container.append(el("p", "entry-desc", text));
    }
  }

  function createAccessor(entry) {
    const keyMap = new Map();
    Object.keys(entry).forEach((key) => keyMap.set(normalizeKey(key), key));
    const used = new Set();
    return {
      take(candidates) {
        for (const candidate of candidates) {
          const actual = keyMap.get(normalizeKey(candidate));
          if (actual === undefined || used.has(actual)) continue;
          used.add(actual);
          if (meaningful(entry[actual])) return entry[actual];
        }
        return undefined;
      },
      rest() {
        return Object.entries(entry)
          .filter(([key, value]) => !used.has(key) && meaningful(value))
          .map(([key, value]) => [labelize(key), value]);
      },
    };
  }

  function linkLabel(value) {
    const text = asText(value);
    const href = safeHref(text, true);
    if (!href) return text;
    if (/^https?:/i.test(href)) {
      try {
        return new URL(href).hostname.replace(/^www\./i, "");
      } catch {
        return "Open link";
      }
    }
    return text;
  }

  function appendMetaLink(container, value) {
    const text = asText(value);
    if (!meaningful(text)) return;
    const href = safeHref(text, true);
    if (!href) {
      container.append(el("span", "", text));
      return;
    }
    const anchor = el("a", "entry-link", linkLabel(text));
    anchor.href = href;
    if (/^https?:/i.test(href)) {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
    container.append(anchor);
  }

  function appendMetaText(container, value) {
    const text = asText(value);
    if (meaningful(text)) container.append(el("span", "", text));
  }

  function appendRestFields(body, rest) {
    if (!rest.length) return;
    const fields = el("div", "entry-fields");
    rest.forEach(([label, value]) => {
      const row = el("div", "entry-field");
      row.append(el("span", "entry-field-label", label));
      const valueNode = el("span", "entry-field-value");
      if (Array.isArray(value)) {
        const items = value.map(asText).filter(meaningful);
        valueNode.textContent = items.join(", ");
      } else {
        valueNode.textContent = asText(value);
      }
      row.append(valueNode);
      fields.append(row);
    });
    body.append(fields);
  }

  function renderEntry(entry, kind) {
    const isObject = entry && typeof entry === "object" && !Array.isArray(entry);
    const data = isObject ? entry : { details: asText(entry) };
    const accessor = createAccessor(data);
    let title = "";
    let subtitle = "";
    let dates = "";
    let location = "";
    let link = "";
    let description;
    let bullets;
    let technologies;

    if (kind === "education") {
      const institution = accessor.take(["institution", "university", "school", "college", "organization"]);
      const degree = accessor.take(["degree", "qualification", "program", "course"]);
      const field = accessor.take(["field_of_study", "field", "major", "specialization", "branch", "concentration"]);
      dates = accessor.take(["dates", "date", "duration", "period", "year", "years", "graduation_date"]);
      location = accessor.take(["location", "city", "country"]);
      description = accessor.take(["details", "description", "summary", "coursework", "relevant_coursework", "grade", "cgpa", "gpa"]);
      bullets = accessor.take(["highlights", "achievements"]);
      title = asText(institution) || asText(degree) || "Education";
      subtitle = [institution ? asText(degree) : "", asText(field)].filter(meaningful).join(" · ");
    } else if (kind === "work") {
      const company = accessor.take(["company", "organization", "employer", "firm", "company_name"]);
      const role = accessor.take(["role", "position", "job_title", "title", "designation"]);
      dates = accessor.take(["dates", "date", "duration", "period", "start_date", "end_date", "employment_dates"]);
      location = accessor.take(["location", "city", "country", "remote", "work_mode"]);
      description = accessor.take(["description", "summary", "details", "overview"]);
      bullets = accessor.take(["highlights", "achievements", "responsibilities", "key_achievements", "accomplishments", "bullets"]);
      title = asText(role) || asText(company) || "Work Experience";
      subtitle = role && company ? asText(company) : "";
    } else if (kind === "projects") {
      const name = accessor.take(["name", "title", "project_name"]);
      description = accessor.take(["description", "summary", "details", "overview"]);
      technologies = accessor.take(["technologies", "tech_stack", "tools", "skills", "stack", "technologies_used"]);
      bullets = accessor.take(["highlights", "features", "achievements", "key_features", "responsibilities", "accomplishments"]);
      dates = accessor.take(["dates", "date", "duration", "period", "year"]);
      link = accessor.take(["link", "url", "github", "github_url", "live_url", "demo_url", "repository", "repo"]);
      title = asText(name) || "Project";
    } else if (kind === "certifications") {
      const name = accessor.take(["name", "title", "certification", "certificate", "certification_name"]);
      const issuer = accessor.take(["issuer", "organization", "provider", "authority", "issued_by", "institute"]);
      dates = accessor.take(["date", "year", "dates", "issued", "issue_date"]);
      const credential = accessor.take(["credential_id", "credential", "id", "license_number", "certification_id"]);
      link = accessor.take(["link", "url", "credential_url", "verify_link", "verification_url"]);
      description = accessor.take(["details", "description", "summary", "skills"]);
      title = asText(name) || "Certification";
      subtitle = asText(issuer);
      if (meaningful(credential)) {
        location = `ID: ${asText(credential)}`;
      }
    }

    const card = el("article", "entry-card");
    const head = el("div", "entry-head");
    const headText = el("div", "entry-head-text");
    headText.append(el("h4", "entry-title", title));
    if (meaningful(subtitle)) headText.append(el("p", "entry-subtitle", subtitle));
    head.append(headText);

    const meta = el("div", "entry-meta");
    appendMetaText(meta, dates);
    appendMetaText(meta, location);
    appendMetaLink(meta, link);
    if (meta.childNodes.length) head.append(meta);
    card.append(head);

    const body = el("div", "entry-body");
    renderDetailBlock(body, description);
    if (meaningful(technologies)) {
      const techRow = el("div", "tech-row");
      techRow.append(el("span", "tech-label", "Tech"));
      techRow.append(renderChipList(toChipItems(technologies)));
      body.append(techRow);
    }
    if (meaningful(bullets)) {
      const items = toList(bullets);
      if (items.length) body.append(bulletList(items));
    }
    appendRestFields(body, accessor.rest());
    if (body.childNodes.length) card.append(body);
    return card;
  }

  function renderEntries(value, kind) {
    let entries = [];
    if (Array.isArray(value)) {
      entries = value;
    } else if (value && typeof value === "object") {
      entries = [value];
    } else if (meaningful(value)) {
      entries = [{ details: asText(value) }];
    }
    entries = entries.filter(meaningful);
    if (!entries.length) return emptySection();
    const list = el("div", "entry-list");
    entries.forEach((entry) => list.append(renderEntry(entry, kind)));
    return list;
  }

  function renderOverview(value) {
    const text = asText(value);
    return meaningful(text) ? el("p", "overview-text", text) : emptySection();
  }

  function renderContact(value) {
    const contact = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const entries = Object.entries(contact).filter(([, item]) => meaningful(item));
    if (!entries.length) return emptySection();
    const grid = el("div", "contact-grid");
    entries.forEach(([key, item]) => {
      const card = el("div", "contact-item");
      card.append(el("p", "contact-label", labelize(key)));
      if (Array.isArray(item)) {
        card.append(renderChipList(toChipItems(item), "", true));
      } else {
        const paragraph = el("p", "contact-value");
        const text = asText(item);
        const href = safeHref(text, isLinkKey(key));
        if (href) {
          const anchor = el("a", "", text);
          anchor.href = href;
          if (/^https?:/i.test(href)) {
            anchor.target = "_blank";
            anchor.rel = "noopener noreferrer";
          }
          paragraph.append(anchor);
        } else {
          paragraph.textContent = text;
        }
        card.append(paragraph);
      }
      grid.append(card);
    });
    return grid;
  }

  function renderSkills(value) {
    let groups = [];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      groups = Object.entries(value)
        .map(([key, items]) => [labelize(key), toChipItems(items)])
        .filter(([, items]) => items.length);
    } else {
      const items = toChipItems(value);
      if (items.length) groups = [["Skills", items]];
    }
    if (!groups.length) return emptySection();
    const wrap = el("div", "skill-groups");
    groups.forEach(([label, items]) => {
      const group = el("div", "skill-group");
      group.append(el("p", "skill-category", label));
      group.append(renderChipList(items));
      wrap.append(group);
    });
    return wrap;
  }

  function achievementText(item) {
    if (typeof item === "string") return item.trim();
    if (item && typeof item === "object") {
      const title = item.title || item.name || item.achievement || item.description || item.detail || "";
      const extras = [item.issuer, item.organization, item.date, item.year]
        .filter(meaningful)
        .map(asText);
      if (meaningful(title)) {
        return extras.length ? `${asText(title)} — ${extras.join(" · ")}` : asText(title);
      }
      return asText(item);
    }
    return asText(item);
  }

  function renderAchievements(value) {
    let rawItems = [];
    if (Array.isArray(value)) rawItems = value;
    else if (typeof value === "string") rawItems = toList(value);
    else if (value && typeof value === "object") rawItems = Object.values(value);
    const items = rawItems.map(achievementText).filter(meaningful);
    if (!items.length) return emptySection();
    const list = el("ul", "achievement-list");
    items.forEach((text) => {
      const li = el("li");
      const mark = el("span", "achievement-mark");
      mark.setAttribute("aria-hidden", "true");
      mark.innerHTML = ICONS.check;
      li.append(mark, el("span", "", text));
      list.append(li);
    });
    return list;
  }

  function buildSection(index, title, content) {
    const section = el("section", "summary-section");
    const head = el("div", "section-head");
    head.append(el("span", "section-number", String(index)), el("h3", "section-title", title));
    const body = el("div", "section-body");
    const nodes = Array.isArray(content) ? content : [content];
    nodes.forEach((node) => {
      if (node) body.append(node);
    });
    section.append(head, body);
    return section;
  }

  function metaChip(text, extraClass = "") {
    return el("span", ["meta-chip", extraClass].filter(Boolean).join(" "), text);
  }

  function renderMeta(data) {
    els.resultMeta.replaceChildren();
    const provider = data.provider || "AI";
    const modelLabel = data.model ? `${provider} · ${data.model}` : provider;
    els.resultMeta.append(metaChip(modelLabel, "accent"));
    els.resultMeta.append(metaChip(sourceLabel(data.source_type)));
    if (data.used_gemini_ocr) els.resultMeta.append(metaChip("Gemini OCR used", "cyan"));
    if (typeof data.elapsed_seconds === "number") {
      els.resultMeta.append(metaChip(`${data.elapsed_seconds.toFixed(1)}s`));
    }
    if (!data.structured) els.resultMeta.append(metaChip("Raw output", "cyan"));
  }

  function renderResults(data) {
    els.emptyState.classList.add("hidden");
    els.loadingState.classList.add("hidden");
    els.results.classList.remove("hidden");
    els.resultFilename.textContent = data.filename || "Resume";
    renderMeta(data);

    const container = els.sections;
    container.replaceChildren();

    if (!data.structured) {
      const notice = el(
        "p",
        "notice",
        "The AI response could not be parsed into the standard sections. Showing the raw output instead."
      );
      const raw = el("pre", "raw-output", data.raw || data.markdown || "");
      container.append(buildSection(1, "Extracted Summary", [notice, raw]));
    } else {
      const result = data.result || {};
      SECTIONS.forEach((section, index) => {
        const content = section.render(result[section.key]);
        container.append(buildSection(index + 1, section.title, content));
      });
    }

    if (window.matchMedia("(max-width: 980px)").matches) {
      els.results.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function showEmptyState() {
    els.loadingState.classList.add("hidden");
    els.results.classList.add("hidden");
    els.emptyState.classList.remove("hidden");
    els.sections.replaceChildren();
    els.resultFilename.textContent = "";
    els.resultMeta.replaceChildren();
    state.response = null;
  }

  function showLoading(provider) {
    els.emptyState.classList.add("hidden");
    els.results.classList.add("hidden");
    els.loadingState.classList.remove("hidden");
    const filename = state.file ? state.file.name : "resume";
    let message = `Extracting the most important details from ${filename} with ${provider}. Gemini can take up to 3 minutes on longer resumes; Groq is faster for text.`;
    if (provider === "Groq" && (isVisualExtension(filename) || getExtension(filename) === ".pdf")) {
      message = `Reading images or scanned pages with Gemini vision if needed, then analyzing ${filename} with Groq. This can take up to 3 minutes.`;
    } else if (provider === "Groq") {
      message = `Analyzing ${filename} with Groq. Text-based resumes usually finish in a few seconds.`;
    }
    els.loadingTitle.textContent = "Reading your resume";
    els.loadingMessage.textContent = message;
  }

  function setBusy(busy, provider) {
    state.busy = busy;
    els.submitBtn.disabled = busy || !state.file;
    els.submitLabel.textContent = busy ? "Extracting summary..." : "Extract resume summary";
    els.btnSpinner.classList.toggle("hidden", !busy);
    els.removeFileBtn.disabled = busy || !state.file;
    if (busy) {
      showLoading(provider);
      els.dropZone.setAttribute("aria-disabled", "true");
    } else {
      els.dropZone.removeAttribute("aria-disabled");
    }
  }

  function showFormError(message) {
    els.formError.textContent = message;
    els.formError.classList.remove("hidden");
  }

  function clearFormError() {
    els.formError.textContent = "";
    els.formError.classList.add("hidden");
  }

  function validateFile(file) {
    const extension = getExtension(file.name);
    if (!extension) {
      return "The file has no extension. Upload a PDF, DOCX, TXT, MD, JPG, PNG, or another supported file type.";
    }
    if (extension === ".doc") {
      return "Legacy .doc files are not supported. Save the resume as .docx or .pdf and upload again.";
    }
    if (!extensionSet.has(extension)) {
      return `Unsupported file type (${extension}). Supported types: ${Array.from(extensionSet).join(", ")}.`;
    }
    if (file.size === 0) return "The selected file is empty.";
    if (file.size > maxBytes) {
      return `The file is too large (${formatBytes(file.size)}). Maximum size is ${maxMb} MB.`;
    }
    return "";
  }

  function setFile(file) {
    if (!file || state.busy) return;
    const problem = validateFile(file);
    if (problem) {
      showFormError(problem);
      els.fileInput.value = "";
      return;
    }
    state.file = file;
    clearFormError();
    els.fileName.textContent = file.name;
    els.fileMeta.textContent = `${fileTypeLabel(file.name)} · ${formatBytes(file.size)}`;
    els.dropZone.classList.add("hidden");
    els.fileCard.classList.remove("hidden");
    els.submitBtn.disabled = false;
    showEmptyState();
  }

  function removeFile() {
    if (state.busy) return;
    state.file = null;
    els.fileInput.value = "";
    els.dropZone.classList.remove("hidden");
    els.fileCard.classList.add("hidden");
    els.submitBtn.disabled = true;
    clearFormError();
    showEmptyState();
  }

  function getSelectedProvider() {
    const selected = document.querySelector('input[name="provider"]:checked');
    return selected ? selected.value : "Gemini";
  }

  function updateProviderNote() {
    const provider = getSelectedProvider();
    els.providerNote.textContent =
      provider === "Gemini"
        ? "Gemini reads images, scanned PDFs, and text documents directly in one step."
        : "Groq analyzes text-based resumes quickly. Images and scanned PDFs are first transcribed with Gemini vision, then analyzed by Groq.";
  }

  function showToast(message) {
    window.clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.classList.remove("hidden");
    state.toastTimer = window.setTimeout(() => {
      els.toast.classList.add("hidden");
    }, 2400);
  }

  async function copyText(text) {
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("Clipboard API unavailable");
      }
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
      } finally {
        textarea.remove();
      }
    }
    showToast("Summary copied to clipboard");
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function baseFilename() {
    const name = (state.response && state.response.filename) || (state.file && state.file.name) || "resume";
    return name.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "_") || "resume";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (state.busy) return;
    if (!state.file) {
      showFormError("Choose a resume file first.");
      return;
    }
    const provider = getSelectedProvider();
    clearFormError();
    setBusy(true, provider);

    const formData = new FormData();
    formData.append("file", state.file, state.file.name);
    formData.append("provider", provider);

    try {
      const response = await fetch("/api/extract", {
        method: "POST",
        body: formData,
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        throw new Error((payload && payload.error) || `Request failed with status ${response.status}.`);
      }
      if (!payload || typeof payload !== "object" || !payload.result) {
        throw new Error("The server returned an unexpected response.");
      }
      state.response = payload;
      renderResults(payload);
    } catch (error) {
      showFormError(error.message || "Something went wrong while extracting the resume.");
      showEmptyState();
    } finally {
      setBusy(false);
    }
  }

  function init() {
    els.form = document.getElementById("extract-form");
    els.dropZone = document.getElementById("drop-zone");
    els.fileInput = document.getElementById("file-input");
    els.fileCard = document.getElementById("file-card");
    els.fileName = document.getElementById("file-name");
    els.fileMeta = document.getElementById("file-meta");
    els.removeFileBtn = document.getElementById("remove-file-btn");
    els.providerNote = document.getElementById("provider-note");
    els.formError = document.getElementById("form-error");
    els.submitBtn = document.getElementById("submit-btn");
    els.submitLabel = document.getElementById("submit-label");
    els.btnSpinner = els.submitBtn.querySelector(".btn-spinner");
    els.emptyState = document.getElementById("empty-state");
    els.loadingState = document.getElementById("loading-state");
    els.loadingTitle = document.getElementById("loading-title");
    els.loadingMessage = document.getElementById("loading-message");
    els.results = document.getElementById("results");
    els.resultFilename = document.getElementById("result-filename");
    els.resultMeta = document.getElementById("result-meta");
    els.sections = document.getElementById("sections");
    els.copyBtn = document.getElementById("copy-btn");
    els.downloadTxtBtn = document.getElementById("download-txt-btn");
    els.downloadJsonBtn = document.getElementById("download-json-btn");
    els.toast = document.getElementById("toast");

    maxMb = Number(els.form.dataset.maxMb) || 16;
    maxBytes = maxMb * 1024 * 1024;
    extensionSet = new Set(
      String(els.form.dataset.extensions || "")
        .split(",")
        .map((ext) => ext.trim().toLowerCase())
        .filter(Boolean)
    );

    els.dropZone.addEventListener("click", () => {
      if (!state.busy) els.fileInput.click();
    });
    els.dropZone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (!state.busy) els.fileInput.click();
      }
    });
    els.fileInput.addEventListener("change", () => {
      const file = els.fileInput.files && els.fileInput.files[0];
      els.fileInput.value = "";
      if (file) setFile(file);
    });
    els.removeFileBtn.addEventListener("click", removeFile);

    ["dragenter", "dragover"].forEach((eventName) => {
      els.dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!state.busy) els.dropZone.classList.add("dragover");
      });
    });
    ["dragleave", "dragend"].forEach((eventName) => {
      els.dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        event.stopPropagation();
        els.dropZone.classList.remove("dragover");
      });
    });
    els.dropZone.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      els.dropZone.classList.remove("dragover");
      if (state.busy) return;
      const files = event.dataTransfer && event.dataTransfer.files;
      if (!files || !files.length) return;
      if (files.length > 1) {
        showFormError("Please upload one resume file at a time.");
        return;
      }
      setFile(files[0]);
    });
    window.addEventListener("dragover", (event) => event.preventDefault());
    window.addEventListener("drop", (event) => event.preventDefault());

    document.querySelectorAll('input[name="provider"]').forEach((radio) => {
      radio.addEventListener("change", updateProviderNote);
    });

    els.form.addEventListener("submit", handleSubmit);

    els.copyBtn.addEventListener("click", () => {
      if (!state.response) return;
      copyText(state.response.markdown || state.response.raw || "");
    });
    els.downloadTxtBtn.addEventListener("click", () => {
      if (!state.response) return;
      const content = state.response.markdown || state.response.raw || "";
      downloadFile(`${baseFilename()}-summary.txt`, content, "text/plain;charset=utf-8");
      showToast("TXT file downloaded");
    });
    els.downloadJsonBtn.addEventListener("click", () => {
      if (!state.response) return;
      downloadFile(
        `${baseFilename()}-summary.json`,
        JSON.stringify(state.response, null, 2),
        "application/json;charset=utf-8"
      );
      showToast("JSON file downloaded");
    });

    updateProviderNote();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

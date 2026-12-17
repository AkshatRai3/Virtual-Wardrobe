import { WARDROBE_ITEMS as items } from "./wardrobe.js";

(() => {
  "use strict";

  const categories = ["top", "bottom", "shoes", "outerwear"];
  const categoryLabels = { top: "Top", bottom: "Bottom", shoes: "Shoes", outerwear: "Outerwear" };
  const colorNames = [
    { name: "Black", rgb: [35, 36, 38] },
    { name: "White", rgb: [242, 240, 233] },
    { name: "Grey", rgb: [139, 140, 137] },
    { name: "Navy", rgb: [38, 54, 80] },
    { name: "Olive", rgb: [112, 121, 82] },
    { name: "Beige", rgb: [200, 173, 131] },
    { name: "Cream", rgb: [238, 231, 217] },
    { name: "Denim", rgb: [88, 116, 140] },
    { name: "Brown", rgb: [128, 87, 57] },
    { name: "Camel", rgb: [184, 135, 94] },
    { name: "Maroon", rgb: [112, 42, 57] },
    { name: "Mustard", rgb: [199, 157, 48] },
    { name: "Red", rgb: [190, 56, 49] },
    { name: "Blue", rgb: [62, 115, 174] },
    { name: "Green", rgb: [71, 133, 87] },
    { name: "Pink", rgb: [214, 137, 155] },
    { name: "Purple", rgb: [117, 83, 144] },
    { name: "Orange", rgb: [213, 122, 49] }
  ];
  const neutralNames = new Set(["Black", "White", "Grey", "Beige", "Cream"]);
  const verdicts = {
    high: ["Ate and left no crumbs 🔥", "Straight heat, no cap", "Main character energy unlocked"],
    good: ["Solid fit, lowkey clean", "W combo, passes the vibe check"],
    mid: ["It’s giving mid, ngl", "Kinda safe, needs a little sauce"],
    low: ["Bro is fighting demons with those colors 💀", "Lowkey a crime scene, hit shuffle bestie"]
  };
  const state = {
    outfit: { top: null, bottom: null, shoes: null, outerwear: null },
    builder: { top: null, bottom: null, shoes: null, outerwear: null },
    locks: new Set(),
    occasion: "All",
    categoryFilter: "all",
    search: "",
    favorites: readStored("closet-club-favorites", []),
    currentMode: "auto",
    toastTimer: null
  };
  let transformersPromise;
  let classifierPromise;
  let backgroundRemovalPromise;
  let classifierFailure = null;
  let backgroundRemovalFailure = null;
  let classifierFailureReported = false;
  let backgroundFailureReported = false;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const html = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

  function readStored(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (error) {
      console.warn(`Could not read ${key} from local storage.`, error);
      return fallback;
    }
  }

  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      console.error(`Could not save ${key} to local storage.`, error);
      showToast("Couldn’t save locally. Check your browser storage settings.");
      return false;
    }
  }

  function inferCategory(item) {
    const text = `${item.name} ${item.image}`.toLowerCase();
    if (/\b(shoe|sneaker|boot|loafer|sandal|heel)\w*/.test(text)) return "shoes";
    if (/\b(jacket|blazer|coat|outerwear|cardigan|vest|parka)\w*/.test(text)) return "outerwear";
    if (/\b(jean|chino|pant|trouser|short|skirt|legging)\w*/.test(text)) return "bottom";
    if (/\b(shirt|tee|t-shirt|top|hoodie|sweater|sweatshirt|blouse|polo)\w*/.test(text)) return "top";
    return null;
  }

  function setAIStatus(message, status = "working") {
    const indicator = $("#ai-status");
    indicator.textContent = message;
    indicator.title = message;
    indicator.dataset.state = status;
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Could not load image: ${source}`));
      image.src = source;
    });
  }

  async function imageHasTransparency(source) {
    const image = await loadImage(source);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas 2D context is unavailable.");
    canvas.width = 48;
    canvas.height = 48;
    context.drawImage(image, 0, 0, 48, 48);
    const { data } = context.getImageData(0, 0, 48, 48);
    let transparentPixels = 0;
    for (let index = 3; index < data.length; index += 4) {
      if (data[index] < 245) transparentPixels++;
    }
    return transparentPixels > 20;
  }

  function loadTransformers() {
    if (!transformersPromise) {
      transformersPromise = import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1");
    }
    return transformersPromise;
  }

  function getCategoryClassifier() {
    if (!classifierPromise) {
      setAIStatus("Downloading garment-recognition model · about 300 MB on first use");
      classifierPromise = loadTransformers().then(({ pipeline }) => pipeline(
        "zero-shot-image-classification",
        "Xenova/clip-vit-base-patch32",
        {
          dtype: "q4",
          progress_callback: (progress) => {
            if (typeof progress.progress === "number") {
              setAIStatus(`Downloading garment model · ${Math.round(progress.progress)}%`);
            }
          }
        }
      ));
    }
    return classifierPromise;
  }

  async function classifyGarment(source) {
    if (classifierFailure) return null;
    const labels = [
      { category: "top", prompt: "a single clothing top, such as a t-shirt, shirt, blouse, sweater or hoodie" },
      { category: "bottom", prompt: "a single pair of pants, jeans, trousers, shorts or a skirt" },
      { category: "shoes", prompt: "a pair of shoes, sneakers, boots or sandals" },
      { category: "outerwear", prompt: "a single jacket, coat, blazer or other outerwear garment" },
      { category: null, prompt: "an object that is not a clothing item" }
    ];
    try {
      const classifier = await getCategoryClassifier();
      const predictions = await classifier(source, labels.map((label) => label.prompt), { topk: labels.length });
      const best = predictions[0];
      if (!best || best.score < 0.22) return null;
      const category = labels.find((label) => label.prompt === best.label)?.category || null;
      return category ? { category, confidence: best.score } : null;
    } catch (error) {
      classifierFailure = error;
      throw error;
    }
  }

  function getBackgroundRemover() {
    if (!backgroundRemovalPromise) {
      backgroundRemovalPromise = import("https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm")
        .then((module) => {
          const removeBackground = module.removeBackground || module.default;
          if (typeof removeBackground !== "function") {
            throw new Error("The background-removal module did not expose its expected API.");
          }
          return removeBackground;
        });
    }
    return backgroundRemovalPromise;
  }

  async function removeImageBackground(piece, index, total) {
    if (await imageHasTransparency(piece.item.image)) return;
    if (backgroundRemovalFailure) throw backgroundRemovalFailure;
    setAIStatus(`Removing backgrounds · ${index + 1}/${total}`);
    let removeBackground;
    try {
      removeBackground = await getBackgroundRemover();
    } catch (error) {
      backgroundRemovalFailure = error;
      throw error;
    }
    const source = await loadImage(piece.item.image);
    const scale = Math.min(1, 1024 / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas 2D context is unavailable.");
    canvas.width = Math.round(source.naturalWidth * scale);
    canvas.height = Math.round(source.naturalHeight * scale);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const inputBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not encode the garment image for background removal.")), "image/png");
    });
    let result;
    try {
      result = await removeBackground(inputBlob, {
        model: "isnet_quint8",
        progress: (key, current, totalBytes) => {
          if (totalBytes > 0) {
            const percent = Math.min(100, Math.round((current / totalBytes) * 100));
            setAIStatus(`Loading background model · ${percent}%`);
          } else {
            setAIStatus("Loading background model…");
          }
        }
      });
    } catch (error) {
      backgroundRemovalFailure = error;
      throw error;
    }
    piece.previewUrl = URL.createObjectURL(result);
    piece.backgroundRemoved = true;
  }

  async function prepareWardrobePiece(piece, index, total) {
    const manualCategory = categories.includes(piece.item.category) ? piece.item.category : null;
    let backgroundFailed = false;
    let visualRecognitionFailed = false;
    try {
      await removeImageBackground(piece, index, total);
    } catch (error) {
      if (!backgroundFailureReported) {
        console.error(`Background removal failed for "${piece.name}".`, error);
        backgroundFailureReported = true;
      }
      backgroundFailed = true;
    }
    if (manualCategory) {
      piece.category = manualCategory;
      piece.categorySource = "manual override";
    } else {
      setAIStatus(`Recognizing garments · ${index + 1}/${total}`);
      try {
        const prediction = await classifyGarment(piece.previewUrl);
        if (prediction) {
          piece.category = prediction.category;
          piece.categoryConfidence = prediction.confidence;
          piece.categorySource = "visual recognition";
        }
      } catch (error) {
        if (!classifierFailureReported) {
          console.error(`Visual garment recognition failed for "${piece.name}".`, error);
          classifierFailureReported = true;
        }
        visualRecognitionFailed = true;
      }
      if (classifierFailure) visualRecognitionFailed = true;
      if (!piece.category) {
        piece.category = inferCategory(piece.item);
        piece.categorySource = piece.category ? "filename fallback" : null;
      }
    }
    await detectColor(piece);
    piece.ready = true;
    piece.analysisWarnings = [
      backgroundFailed ? "Background could not be removed" : null,
      visualRecognitionFailed ? "Visual recognition unavailable; used filename fallback" : null,
      piece.category ? null : "Garment type could not be identified"
    ].filter(Boolean);
  }

  function hexFromRgb([r, g, b]) {
    return `#${[r, g, b].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
  }

  function nameColor(rgb) {
    const closest = colorNames.reduce((best, color) => {
      const distance = color.rgb.reduce((sum, channel, index) => sum + ((channel - rgb[index]) ** 2) * [0.8, 1, 0.7][index], 0);
      return !best || distance < best.distance ? { name: color.name, distance } : best;
    }, null);
    return closest.name;
  }

  function getTone([r, g, b]) {
    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    if (max - min < 0.12) return "neutral";
    const hue = hueOf([r, g, b]);
    return hue < 75 || hue >= 345 ? "warm" : hue < 165 ? "cool" : hue < 255 ? "cool" : "warm";
  }

  function hueOf([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    if (!delta) return 0;
    let hue;
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    return (hue * 60 + 360) % 360;
  }

  function detectColor(image) {
    return new Promise((resolve) => {
      const finish = (rgb) => {
        const hex = hexFromRgb(rgb);
        const name = image.item.color || nameColor(rgb);
        image.color = { rgb, hex: image.item.hex || hex, name, tone: image.item.tone || getTone(rgb) };
        resolve(image);
      };
      if (image.item.hex) {
        const match = image.item.hex.match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
        if (match) {
          finish(match.slice(1).map((part) => parseInt(part, 16)));
          return;
        }
      }
      const source = new Image();
      source.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d", { willReadFrequently: true });
          if (!context) throw new Error("Canvas 2D context is unavailable.");
          const size = 48;
          canvas.width = size;
          canvas.height = size;
          context.drawImage(source, 0, 0, size, size);
          const { data } = context.getImageData(0, 0, size, size);
          const buckets = new Map();
          for (let index = 0; index < data.length; index += 16) {
            if (data[index + 3] < 100) continue;
            const rgb = [data[index], data[index + 1], data[index + 2]];
            const key = rgb.map((channel) => Math.round(channel / 16)).join(",");
            const bucket = buckets.get(key) || { count: 0, total: [0, 0, 0] };
            bucket.count++;
            rgb.forEach((channel, part) => { bucket.total[part] += channel; });
            buckets.set(key, bucket);
          }
          const dominant = [...buckets.values()].sort((a, b) => b.count - a.count)[0];
          if (!dominant) throw new Error("The garment image has no visible color pixels.");
          finish(dominant.total.map((total) => total / dominant.count));
        } catch (error) {
          console.error(`Could not analyze the image for "${image.item.name}".`, error);
          image.color = { rgb: [160, 160, 155], hex: "#a0a09b", name: "Unknown", tone: "neutral" };
          image.analysisError = true;
          resolve(image);
        }
      };
      source.onerror = () => {
        console.error(`Could not load wardrobe image: ${image.item.image}`);
        image.color = { rgb: [160, 160, 155], hex: "#a0a09b", name: "Unknown", tone: "neutral" };
        image.analysisError = true;
        resolve(image);
      };
      source.src = image.previewUrl || image.item.image;
    });
  }

  const wardrobe = items.map((item) => ({
    item,
    id: item.id,
    name: item.name,
    category: categories.includes(item.category) ? item.category : null,
    color: { rgb: [160, 160, 155], hex: "#a0a09b", name: "Analyzing", tone: "neutral" },
    previewUrl: item.image,
    ready: false
  }));

  function hueDistance(a, b) {
    const difference = Math.abs(hueOf(a) - hueOf(b));
    return Math.min(difference, 360 - difference);
  }

  function pairHarmony(first, second) {
    if (!first || !second) return 0.6;
    if (neutralNames.has(first.color.name) || neutralNames.has(second.color.name)) return 0.96;
    const distance = hueDistance(first.color.rgb, second.color.rgb);
    if (distance < 22) return 0.85;
    if (distance < 62) return 0.96;
    if (distance > 148 && distance < 212) return 0.92;
    if (distance < 95) return 0.76;
    return 0.34;
  }

  function outfitScore(outfit) {
    const worn = categories.map((category) => outfit[category]).filter(Boolean);
    if (!worn.length) return { score: 0, reason: "Add a few pieces to get a vibe check." };
    const colors = worn.map((piece) => piece.color);
    const pairs = [];
    for (let first = 0; first < worn.length; first++) {
      for (let second = first + 1; second < worn.length; second++) {
        pairs.push({ first: worn[first], second: worn[second], value: pairHarmony(worn[first], worn[second]) });
      }
    }
    const harmony = pairs.length ? pairs.reduce((sum, pair) => sum + pair.value, 0) / pairs.length : 0.72;
    const neutrals = colors.filter((color) => neutralNames.has(color.name)).length;
    const neutralAnchor = neutrals ? Math.min(1, 0.72 + neutrals * 0.14) : 0.53;
    const tones = colors.map((color) => color.tone).filter((tone) => tone !== "neutral");
    const toneBalance = tones.length < 2 || new Set(tones).size < 2 ? 0.85 : 0.73;
    const brightness = colors.map((color) => {
      const [r, g, b] = color.rgb.map((part) => part / 255);
      return .2126 * r + .7152 * g + .0722 * b;
    });
    const contrastRange = Math.max(...brightness) - Math.min(...brightness);
    const contrast = contrastRange > .12 && contrastRange < .82 ? .92 : contrastRange <= .12 ? .62 : .78;
    const complete = ["top", "bottom", "shoes"].filter((category) => outfit[category]).length / 3;
    const score = Math.max(0, Math.min(10, (harmony * .4 + toneBalance * .15 + neutralAnchor * .2 + contrast * .15 + complete * .1) * 10));
    const weakest = pairs.sort((a, b) => a.value - b.value)[0];
    let reason;
    if (weakest && weakest.value < .55) reason = `${weakest.first.color.name} + ${weakest.second.color.name} are pulling in different directions.`;
    else if (neutrals >= 2) reason = `${colors.map((color) => color.name).join(" + ")} — grounded neutrals doing their thing.`;
    else if (weakest) reason = `${weakest.first.color.name} + ${weakest.second.color.name} make a goated color combo.`;
    else reason = `${colors[0].name} is a clean starting point. Add another piece to finish the fit.`;
    return { score, reason };
  }

  function verdictFor(score, wornCount) {
    if (!wornCount) return "Your canvas is ready.";
    const tier = score >= 9 ? "high" : score >= 7 ? "good" : score >= 5 ? "mid" : "low";
    const options = verdicts[tier];
    return options[Math.floor(Math.random() * options.length)];
  }

  function renderRating(outfit, prefix = "") {
    const { score, reason } = outfitScore(outfit);
    const worn = categories.map((category) => outfit[category]).filter(Boolean);
    const scoreNode = $(`#${prefix}score-number`);
    const meter = $(`#${prefix}score-meter-fill`);
    const verdict = $(`#${prefix}verdict`);
    const explanation = $(`#${prefix}score-reason`);
    const palette = $(`#${prefix}palette-strip`);
    const count = $(`#${prefix}palette-count`);
    if (!scoreNode || !palette) return;
    scoreNode.textContent = worn.length ? score.toFixed(1) : "—";
    meter.style.width = `${score * 10}%`;
    verdict.textContent = verdictFor(score, worn.length);
    explanation.textContent = reason;
    palette.innerHTML = worn.map((piece, index) =>
      `<span class="palette-swatch" title="${html(piece.color.name)} ${piece.color.hex}" style="background:${piece.color.hex};animation-delay:${index * 45}ms"></span>`
    ).join("");
    count.textContent = `${worn.length} COLOR${worn.length === 1 ? "" : "S"}`;
  }

  function renderSlots(containerId, outfit, editable) {
    const container = $(`#${containerId}`);
    container.innerHTML = categories.map((category, index) => {
      const piece = outfit[category];
      const lockIcon = state.locks.has(category)
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M16 10V7a4 4 0 0 0-7.5-2"/></svg>';
      const lock = category !== "outerwear" && !editable
        ? `<button class="lock-button ${state.locks.has(category) ? "locked" : ""}" data-lock="${category}" aria-label="${state.locks.has(category) ? "Unlock" : "Lock"} ${category}" title="${state.locks.has(category) ? "Unlock piece" : "Lock piece"}">${lockIcon}</button>`
        : "";
      const inside = piece
        ? `<div class="slot-item"><img src="${html(piece.previewUrl || piece.item.image)}" alt="${html(piece.name)}"><span class="slot-name">${html(piece.name)}</span><span class="slot-color"><i class="color-dot" style="background:${piece.color.hex}"></i>${html(piece.color.name)}</span></div>`
        : `<div class="slot-item empty"><span class="empty-plus">+</span><span class="empty-hint">${editable ? "Tap or drop a piece" : category === "outerwear" ? "Optional layer" : "Styling your piece..."}</span></div>`;
      return `<div class="outfit-slot" data-slot="${category}" data-index="${index}" ${editable ? `aria-label="Drop ${category} here"` : ""}>
        <div class="slot-head"><span class="slot-category">${categoryLabels[category]}</span>${lock}</div>${inside}
      </div>`;
    }).join("");
    $$(".lock-button", container).forEach((button) => button.addEventListener("click", () => {
      const category = button.dataset.lock;
      state.locks.has(category) ? state.locks.delete(category) : state.locks.add(category);
      renderSlots(containerId, outfit, editable);
    }));
    if (editable) bindDropTargets(container, outfit);
  }

  function bindDropTargets(container, outfit) {
    $$(".outfit-slot", container).forEach((slot) => {
      slot.addEventListener("dragover", (event) => {
        event.preventDefault();
        slot.classList.add("drag-over");
      });
      slot.addEventListener("dragleave", () => slot.classList.remove("drag-over"));
      slot.addEventListener("drop", (event) => {
        event.preventDefault();
        slot.classList.remove("drag-over");
        const id = event.dataTransfer.getData("text/plain");
        equipPiece(id, slot.dataset.slot, outfit);
      });
    });
  }

  function renderBuilder() {
    renderSlots("builder-slots", state.builder, true);
    renderRating(state.builder, "builder-");
    renderWardrobe();
  }

  function renderWardrobe() {
    const visible = wardrobe.filter((piece) => {
      const matchesCategory = state.categoryFilter === "all" || piece.category === state.categoryFilter;
      const matchesSearch = `${piece.name} ${piece.color?.name || ""} ${piece.category || ""}`.toLowerCase().includes(state.search);
      return matchesCategory && matchesSearch;
    });
    $("#wardrobe-grid").innerHTML = visible.map((piece) => {
      const equipped = Object.values(state.builder).some((item) => item?.id === piece.id);
      const method = piece.categorySource === "visual recognition"
        ? `AI match · ${Math.round((piece.categoryConfidence || 0) * 100)}%`
        : piece.categorySource || "Category not recognized";
      return `<article class="wardrobe-card ${equipped ? "equipped" : ""} ${piece.ready ? "" : "is-processing"}" draggable="${piece.ready}" data-item="${html(piece.id)}" tabindex="0" role="button" aria-label="${piece.ready ? "Equip" : "Analyzing"} ${html(piece.name)}" aria-disabled="${!piece.ready}">
        <img src="${html(piece.previewUrl || piece.item.image)}" alt="${html(piece.name)}">
        <span class="wardrobe-card-name">${html(piece.name)}</span>
        <span class="wardrobe-card-meta"><span class="category-badge" title="${html(method)}">${html(categoryLabels[piece.category] || (piece.ready ? "Unsorted" : "Analyzing"))}</span><span class="color-dot" style="background:${piece.color?.hex || "#aaa"}" title="${html(piece.color?.name || "Detecting")}"></span></span>
      </article>`;
    }).join("");
    $("#item-count").textContent = `${visible.length} PIECE${visible.length === 1 ? "" : "S"}`;
    $("#all-count").textContent = String(wardrobe.length);
    $$(".wardrobe-card").forEach((card) => {
      card.addEventListener("dragstart", (event) => {
        if (!wardrobe.find((piece) => piece.id === card.dataset.item)?.ready) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData("text/plain", card.dataset.item);
      });
      card.addEventListener("click", () => equipFromCard(card.dataset.item));
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); equipFromCard(card.dataset.item); }
      });
    });
  }

  function equipFromCard(id) {
    const piece = wardrobe.find((item) => item.id === id);
    if (piece && !piece.ready) {
      showToast("This garment is still being analyzed.");
      return;
    }
    if (!piece?.category) {
      showToast("This piece needs a category in wardrobe.js before it can be equipped.");
      return;
    }
    equipPiece(id, piece.category, state.builder);
  }

  function equipPiece(id, category, outfit) {
    const piece = wardrobe.find((item) => item.id === id);
    if (!piece || !categories.includes(category)) return;
    if (piece.category !== category) {
      showToast(`${piece.name} belongs in the ${categoryLabels[piece.category] || "wardrobe"} slot.`);
      return;
    }
    outfit[category] = piece;
    if (outfit === state.builder) renderBuilder();
    else renderAuto();
  }

  function renderAuto(animate = false) {
    renderSlots("auto-slots", state.outfit, false);
    renderRating(state.outfit);
    if (animate) {
      $$(".slot-item img", $("#auto-slots")).forEach((image, index) => {
        image.style.animationDelay = `${index * 65}ms`;
      });
      $("#stage-caption").textContent = "Freshly shuffled. How's the vibe?";
    }
  }

  function occasionItems(category) {
    return wardrobe.filter((piece) => piece.ready && piece.category === category &&
      (state.occasion === "All" || !piece.item.occasions || piece.item.occasions.includes(state.occasion)));
  }

  function generateOutfit() {
    const pools = {
      top: occasionItems("top"),
      bottom: occasionItems("bottom"),
      shoes: occasionItems("shoes"),
      outerwear: occasionItems("outerwear")
    };
    for (const category of ["top", "bottom", "shoes"]) {
      if (state.locks.has(category) && state.outfit[category]) {
        pools[category] = [state.outfit[category]];
      }
    }
    for (const category of ["top", "bottom", "shoes"]) {
      if (!pools[category].length) {
        showToast(`No ${categoryLabels[category].toLowerCase()} match this occasion.`);
        return;
      }
    }
    if (state.locks.has("outerwear") && state.outfit.outerwear) pools.outerwear = [state.outfit.outerwear];
    else pools.outerwear.unshift(null);

    const candidates = [];
    for (const top of pools.top) for (const bottom of pools.bottom) for (const shoes of pools.shoes) {
      for (const outerwear of pools.outerwear) {
        const candidate = { top, bottom, shoes, outerwear };
        const score = outfitScore(candidate).score;
        const previous = categories.every((category) => state.outfit[category]?.id === candidate[category]?.id);
        candidates.push({ candidate, score, previous });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const bestTier = candidates.filter((candidate) => candidate.score >= candidates[0].score - .6);
    const alternatives = bestTier.filter((candidate) => !candidate.previous);
    const options = alternatives.length ? alternatives : bestTier;
    state.outfit = options[Math.floor(Math.random() * options.length)].candidate;
    renderAuto(true);
  }

  function switchMode(mode) {
    state.currentMode = mode;
    $("#auto-mode").classList.toggle("hidden", mode !== "auto");
    $("#builder-mode").classList.toggle("hidden", mode !== "builder");
    $$(".mode-tab").forEach((tab) => {
      const active = tab.dataset.mode === mode;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function saveFit(outfit = state.outfit) {
    const worn = categories.filter((category) => outfit[category]);
    if (!worn.length) {
      showToast("Build a fit before saving it.");
      return;
    }
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: `${outfit.top?.color.name || "New"} ${outfit.bottom?.color.name || "fit"} fit`,
      date: new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      outfit: Object.fromEntries(categories.map((category) => [category, outfit[category]?.id || null]))
    };
    state.favorites.unshift(entry);
    if (store("closet-club-favorites", state.favorites)) {
      updateFavoriteCount();
      renderFavorites();
      showToast("Fit saved to your lookbook ✳");
    }
  }

  function updateFavoriteCount() {
    const count = state.favorites.length;
    $("#saved-count").textContent = `${count} saved fit${count === 1 ? "" : "s"}`;
  }

  function renderFavorites() {
    const list = $("#favorites-list");
    if (!state.favorites.length) {
      list.innerHTML = `<div class="empty-favorites"><strong>Your lookbook starts here.</strong>Save a fit you love and it’ll be waiting for you here.</div>`;
      return;
    }
    list.innerHTML = state.favorites.map((favorite) => {
      const colors = categories.map((category) => wardrobe.find((piece) => piece.id === favorite.outfit[category])?.color?.hex).filter(Boolean);
      return `<article class="favorite-card" data-favorite="${html(favorite.id)}">
        <div class="favorite-card-top"><div><p class="favorite-title">${html(favorite.title)}</p><p class="favorite-date">${html(favorite.date)}</p></div></div>
        <div class="favorite-colors">${colors.map((color) => `<span style="background:${color}"></span>`).join("")}</div>
        <div class="favorite-actions"><button class="favorite-load" data-load="${html(favorite.id)}">Wear this fit</button><button class="favorite-delete" data-delete="${html(favorite.id)}">Remove</button></div>
      </article>`;
    }).join("");
    $$("[data-load]", list).forEach((button) => button.addEventListener("click", () => loadFavorite(button.dataset.load)));
    $$("[data-delete]", list).forEach((button) => button.addEventListener("click", () => deleteFavorite(button.dataset.delete)));
  }

  function loadFavorite(id) {
    const favorite = state.favorites.find((entry) => entry.id === id);
    if (!favorite) return;
    state.outfit = Object.fromEntries(categories.map((category) => [
      category,
      wardrobe.find((piece) => piece.id === favorite.outfit[category]) || null
    ]));
    renderAuto();
    switchMode("auto");
    closeFavorites();
  }

  function deleteFavorite(id) {
    state.favorites = state.favorites.filter((entry) => entry.id !== id);
    if (store("closet-club-favorites", state.favorites)) {
      renderFavorites();
      updateFavoriteCount();
    }
  }

  function openFavorites() {
    $("#favorites-overlay").classList.remove("hidden");
    requestAnimationFrame(() => $("#favorites-overlay").classList.add("open"));
    $("#favorites-panel").classList.add("open");
    $("#favorites-panel").setAttribute("aria-hidden", "false");
  }

  function closeFavorites() {
    $("#favorites-overlay").classList.remove("open");
    $("#favorites-panel").classList.remove("open");
    $("#favorites-panel").setAttribute("aria-hidden", "true");
    setTimeout(() => $("#favorites-overlay").classList.add("hidden"), 250);
  }

  async function initialize() {
    $("#generate-button").disabled = true;
    $("#occasion-filter").disabled = true;
    renderAuto();
    renderBuilder();
    renderFavorites();
    updateFavoriteCount();

    $$(".mode-tab").forEach((tab) => tab.addEventListener("click", () => switchMode(tab.dataset.mode)));
    $("#generate-button").addEventListener("click", generateOutfit);
    $("#occasion-filter").addEventListener("change", (event) => { state.occasion = event.target.value; generateOutfit(); });
    $("#save-fit").addEventListener("click", saveFit);
    $("#save-builder-fit").addEventListener("click", () => saveFit(state.builder));
    $("#clear-stage").addEventListener("click", () => {
      state.builder = { top: null, bottom: null, shoes: null, outerwear: null };
      renderBuilder();
    });
    $("#wardrobe-search").addEventListener("input", (event) => {
      state.search = event.target.value.trim().toLowerCase();
      renderWardrobe();
    });
    $$(".filter-chip").forEach((chip) => chip.addEventListener("click", () => {
      state.categoryFilter = chip.dataset.category;
      $$(".filter-chip").forEach((filter) => filter.classList.toggle("active", filter === chip));
      renderWardrobe();
    }));
    $("#favorites-open").addEventListener("click", openFavorites);
    $("#favorites-close").addEventListener("click", closeFavorites);
    $("#favorites-overlay").addEventListener("click", closeFavorites);
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeFavorites(); });
    $("#theme-toggle").addEventListener("click", () => {
      document.body.classList.toggle("dark");
      store("closet-club-theme", document.body.classList.contains("dark") ? "dark" : "light");
    });
    if (readStored("closet-club-theme", "light") === "dark") document.body.classList.add("dark");

    let warningCount = 0;
    for (const [index, piece] of wardrobe.entries()) {
      setAIStatus(`Analyzing wardrobe · ${index + 1}/${wardrobe.length}`);
      try {
        await prepareWardrobePiece(piece, index, wardrobe.length);
      } catch (error) {
        console.error(`Could not prepare wardrobe item "${piece.name}".`, error);
        piece.analysisWarnings = ["Image analysis failed"];
        piece.ready = true;
      }
      warningCount += piece.analysisWarnings?.length || 0;
      renderWardrobe();
      renderFavorites();
      if (state.currentMode === "builder") renderSlots("builder-slots", state.builder, true);
    }

    $("#generate-button").disabled = false;
    $("#occasion-filter").disabled = false;
    setAIStatus(
      warningCount ? `AI ready · ${warningCount} item warning${warningCount === 1 ? "" : "s"}` : "AI ready · photos stay on this device",
      warningCount ? "warning" : "ready"
    );
    if (warningCount) showToast("Some items need attention; see their category tooltips or browser console.");
    generateOutfit();
  }

  initialize().catch((error) => {
    console.error("Wardrobe startup failed.", error);
    setAIStatus("Wardrobe analysis failed · refresh to retry", "warning");
    showToast("Couldn’t analyze the wardrobe. Check the browser console for details.");
  });
})();

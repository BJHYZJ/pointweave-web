"use strict";

const datasetLabels = { waymo: "", nuscenes: "nuScenes", av2: "Argoverse 2" };
const datasets = new Set(Object.keys(datasetLabels));
const methods = {
  gt: "GT",
  dggt: "DGGT",
  storm: "STORM",
  unisplat: "UniSplat",
  withoutLidar: "PointWeave (without LiDAR)",
  pointweave: "PointWeave",
};

const sections = [...document.querySelectorAll(".gallery-section[data-group]")];
const groups = new Set(sections.map(section => section.dataset.group));
const status = document.querySelector("#gallery-status");

function assetUrl(path) {
  const assets = new URL("assets/", document.baseURI);
  if (typeof path !== "string" || !path.startsWith("assets/")) {
    throw new Error("Video assets require paths relative to the website.");
  }
  const url = new URL(path, document.baseURI);
  if (!url.href.startsWith(assets.href)) throw new Error("Invalid video asset path.");
  return url.href;
}

function readClips(entries) {
  const ids = new Set();
  return entries.map((entry) => {
    const group = entry.group ?? "nvs";
    if (!entry.id || ids.has(entry.id) || !entry.title || !datasets.has(entry.dataset) ||
        !groups.has(group) || !(entry.duration > 0)) {
      throw new Error("Each clip needs a unique ID, a title, a duration and a valid video group.");
    }
    ids.add(entry.id);
    const players = entry.players ? Object.entries(methods)
      .filter(([key]) => Object.hasOwn(entry.players, key))
      .map(([key, label]) => ({
        ...entry.players[key],
        key,
        label: entry.players[key].label ?? label,
      })) : [{
        key: "comparison",
        label: entry.label ?? (group === "reconstruction" ? entry.title : "Comparison"),
        src: entry.src,
        poster: entry.poster,
        width: entry.width,
        height: entry.height,
      }];
    if (!players.length) throw new Error(`Missing video assets for ${entry.id}`);
    return {
      ...entry,
      group,
      players: players.map(player => ({
        ...player,
        src: assetUrl(player.src),
        poster: player.poster ? assetUrl(player.poster) : "",
      })),
    };
  });
}

function showText(element, value) {
  element.textContent = value || "";
  element.hidden = !value;
}

function createPanel(asset, onError) {
  const card = document.createElement("div");
  card.className = "comparison-card";
  card.dataset.method = asset.key;

  const name = document.createElement("span");
  name.className = "comparison-method";
  const methodLabel = asset.key === "withoutLidar" ? methods.withoutLidar : asset.label;
  if ((asset.key === "pointweave" || asset.key === "withoutLidar") && methodLabel.startsWith(methods.pointweave)) {
    const modelName = document.createElement("strong");
    modelName.textContent = methods.pointweave;
    name.append(modelName, methodLabel.slice(methods.pointweave.length));
  } else {
    name.textContent = methodLabel;
  }
  name.title = asset.accessibleLabel ?? asset.label;
  if (asset.label.endsWith(", zero-shot)")) {
    const protocol = document.createElement("small");
    protocol.className = "comparison-protocol";
    protocol.textContent = "Zero-shot";
    name.append(protocol);
  }

  const video = document.createElement("video");
  video.controls = true;
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.dataset.source = asset.src;
  video.setAttribute("aria-label", asset.accessibleLabel ?? asset.label);
  if (asset.poster) video.poster = asset.poster;
  if (Number.isInteger(asset.width) && Number.isInteger(asset.height) &&
      asset.width > 0 && asset.height > 0) {
    video.width = asset.width;
    video.height = asset.height;
  } else {
    video.className = "comparison-composite";
  }

  card.append(video, name);
  video.addEventListener("error", () => onError(video, asset.label));
  return { card, video, asset };
}

async function loadPanel({ video, asset }, signal) {
  if (window.location.protocol === "file:") {
    video.src = asset.src;
    return;
  }

  const response = await fetch(asset.src, { signal });
  if (!response.ok || response.status === 206) {
    throw new Error(`Could not download the full ${asset.label} video: HTTP ${response.status}`);
  }
  const media = await response.blob();
  if (!signal.aborted) video.src = URL.createObjectURL(media);
}

function queueAutoplay(scenes) {
  if (!scenes.length) return;
  const pending = new Set(scenes);
  const listeners = new AbortController();

  function clearRequest(scene) {
    scene.cancelAutoplay = undefined;
    scene.grid.setAttribute("aria-busy", "false");
  }

  function startWhenReady() {
    for (const scene of pending) {
      if (scene.media.some(video => video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)) return;
    }
    listeners.abort();
    for (const scene of pending) clearRequest(scene);
    for (const scene of pending) scene.play();
    pending.clear();
  }

  for (const scene of scenes) {
    scene.cancelAutoplay = () => {
      pending.delete(scene);
      clearRequest(scene);
      startWhenReady();
    };
    scene.grid.setAttribute("aria-busy", "true");
    for (const video of scene.media) {
      video.addEventListener("canplay", startWhenReady, { signal: listeners.signal });
      video.preload = "auto";
    }
  }
  startWhenReady();
}

function setupGallery(section, clips) {
  const gallery = section.querySelector("figure");
  const stage = section.querySelector(".scene-stage");
  const grid = section.querySelector(".comparison-grid");
  const previous = section.querySelector(".scene-arrow.previous");
  const next = section.querySelector(".scene-arrow.next");
  const dots = section.querySelector(".scene-dots");
  const title = section.querySelector(".scene-title");
  const description = section.querySelector(".scene-description");
  const playerStatus = section.querySelector(".player-status");
  const announcement = section.querySelector(".scene-announcement");
  const multiple = clips.length > 1;
  let currentIndex = -1;
  let currentScene;

  function onVideoError(video, label) {
    if (!currentScene?.media.includes(video)) return;
    currentScene.cancelAutoplay?.();
    showText(playerStatus, `${label} could not be loaded.`);
  }

  function selectScene(index, autoplay = true) {
    const selected = (index + clips.length) % clips.length;
    currentScene?.cancelAutoplay?.();
    currentScene?.downloads.abort();
    for (const video of currentScene?.media ?? []) {
      const source = video.getAttribute("src");
      video.pause();
      video.removeAttribute("src");
      video.load();
      if (source?.startsWith("blob:")) URL.revokeObjectURL(source);
    }
    currentIndex = selected;
    const clip = clips[currentIndex];
    title.textContent = clip.title;
    const datasetLabel = clip.group === "nvs" ? datasetLabels[clip.dataset] : "";
    showText(description, datasetLabel && clip.description ? `${datasetLabel} · ${clip.description}` : clip.description);
    showText(playerStatus, "");
    grid.dataset.count = String(clip.players.length);
    const panels = clip.players.map(asset => createPanel(asset, onVideoError));
    const media = panels.map(panel => panel.video);
    const scene = {
      grid,
      media,
      downloads: new AbortController(),
      async play() {
        try {
          await Promise.all(media.map(video => video.play()));
        } catch (error) {
          if (currentScene !== scene || error.name === "AbortError") return;
          for (const video of media) video.pause();
          if (error.name !== "NotAllowedError" && playerStatus.hidden) {
            showText(playerStatus, "The comparison could not be played.");
          }
        }
      },
    };
    currentScene = scene;
    for (const video of media) {
      video.addEventListener("play", () => scene.cancelAutoplay?.());
      video.addEventListener("ended", () => {
        if (currentScene === scene && media.every(player => player.ended)) {
          selectScene(selected + 1);
        }
      });
    }
    grid.replaceChildren(...panels.map(panel => panel.card));
    for (const panel of panels) {
      loadPanel(panel, scene.downloads.signal).catch(() => {
        if (!scene.downloads.signal.aborted) onVideoError(panel.video, panel.asset.label);
      });
    }

    for (const [number, button] of Array.from(dots.children).entries()) {
      if (number === currentIndex) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    announcement.textContent = `Scene ${currentIndex + 1} of ${clips.length}, ${clip.title}`;
    if (autoplay) queueAutoplay([scene]);
    return scene;
  }

  dots.replaceChildren(...clips.map((clip, index) => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "scene-dot";
    dot.dataset.sceneId = clip.id;
    dot.setAttribute("aria-label", `Show scene ${index + 1}, ${clip.title}`);
    dot.setAttribute("aria-controls", grid.id);
    dot.addEventListener("click", () => selectScene(index));
    return dot;
  }));
  previous.addEventListener("click", () => selectScene(currentIndex - 1));
  next.addEventListener("click", () => selectScene(currentIndex + 1));
  gallery.addEventListener("keydown", (event) => {
    if (event.target.closest(".comparison-card") ||
        event.altKey || event.ctrlKey || event.metaKey || !multiple) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      selectScene(currentIndex + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });
  stage.dataset.multiple = String(multiple);
  for (const control of [dots, previous, next]) control.hidden = !multiple;
  const firstScene = selectScene(0, false);
  gallery.hidden = false;
  section.hidden = false;
  return firstScene;
}

function loadGallery() {
  try {
    const data = document.querySelector("#showcase-data");
    const references = document.querySelector("#showcase-references-data");
    const recorded = JSON.parse(references?.textContent ?? "{}");
    const showcase = JSON.parse(data.textContent).map(entry => {
      const reference = recorded[entry.id];
      if (!reference || !entry.players) return entry;
      const gt = {
        ...reference,
        label: methods.gt,
        accessibleLabel: entry.group === "exploration" ? "GT (recorded original camera)" : methods.gt,
      };
      return { ...entry, players: { ...entry.players, gt } };
    });
    const reconstruction = document.querySelector("#reconstruction-data");
    const reconstructionClips = JSON.parse(reconstruction?.textContent ?? "[]")
      .map(clip => ({ ...clip, group: "reconstruction" }));
    const clips = readClips([...showcase, ...reconstructionClips]);
    if (!clips.length) {
      showText(status, "No videos are available.");
      return;
    }
    const firstScenes = [];
    for (const section of sections) {
      const selection = clips.filter(clip => clip.group === section.dataset.group);
      if (selection.length) firstScenes.push(setupGallery(section, selection));
      else section.hidden = true;
    }
    status.hidden = true;
    queueAutoplay(firstScenes);
  } catch (error) {
    showText(status, "The video list could not be loaded.");
    console.error(error);
  }
}

loadGallery();

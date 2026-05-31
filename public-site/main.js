(function () {
  const body = document.body;
  const navToggle = document.querySelector("[data-nav-toggle]");
  const nav = document.querySelector("[data-nav]");

  if (navToggle && nav) {
    navToggle.addEventListener("click", () => {
      const isOpen = navToggle.getAttribute("aria-expanded") === "true";
      navToggle.setAttribute("aria-expanded", String(!isOpen));
      body.classList.toggle("nav-open", !isOpen);
    });

    nav.addEventListener("click", (event) => {
      if (event.target instanceof HTMLAnchorElement) {
        navToggle.setAttribute("aria-expanded", "false");
        body.classList.remove("nav-open");
      }
    });

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        navToggle.setAttribute("aria-expanded", "false");
        body.classList.remove("nav-open");
      }
    });
  }

  const screenshotBasePath = "assets/screenshots/";
  const screenshotFiles = {
    "editor-workspace": ["editor-workspace.png"],
    "edit-from-transcription": ["edit-from-transcription.svg"],
    transcription: ["transcription.svg"],
    captions: ["captions.svg"],
    "transcript-ai": [
      "edit-from-transcription.svg",
      "transcription.svg",
      "captions.svg",
    ],
  };

  const getScreenshotCandidates = (key) => {
    const files = screenshotFiles[key] || [`${key}.png`];
    return [...new Set(files)].map((file) => `${screenshotBasePath}${file}`);
  };

  const loadScreenshot = (image, candidates, index) => {
    const source = candidates[index];

    if (!source) {
      return;
    }

    const probe = new Image();

    probe.addEventListener("load", () => {
      image.src = source;
      image.hidden = false;

      const frame = image.closest(".hero-visual, .visual-panel");
      if (frame) {
        frame.classList.add("has-image");
      }
    });

    probe.addEventListener("error", () => {
      loadScreenshot(image, candidates, index + 1);
    });

    probe.src = source;
  };

  document.querySelectorAll("img[data-screenshot]").forEach((image) => {
    if (!(image instanceof HTMLImageElement)) {
      return;
    }

    const key = image.dataset.screenshot;
    if (!key) {
      return;
    }

    loadScreenshot(image, getScreenshotCandidates(key), 0);
  });
})();

(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const drawings = new Map();
  const bursts = new Map();
  const gridButton = document.querySelector(".hero-grid");
  const svgNS = "http://www.w3.org/2000/svg";

  // 外层固定原图的旋转和位置，内层专门负责临时的偏移与碎裂。
  for (const svg of document.querySelectorAll("svg[data-art]")) {
    const cells = Array.from(svg.querySelectorAll("rect"), rect => {
      const size = rect.width.baseVal.value;
      const matrix = rect.transform.baseVal.consolidate().matrix;
      const center = new DOMPoint(size / 2, size / 2).matrixTransform(matrix);
      const anchor = document.createElementNS(svgNS, "g");
      anchor.setAttribute("transform", rect.getAttribute("transform"));
      rect.removeAttribute("transform");
      rect.replaceWith(anchor);
      anchor.append(rect);
      return { rect, anchor, size, x: center.x, y: center.y, matrix };
    });
    drawings.set(svg.dataset.art, { svg, cells });
  }

  function pointAt(art, event) {
    const box = art.svg.viewBox.baseVal;
    if (!event || (event.detail === 0 && event.type === "click")) {
      return new DOMPoint(box.x + box.width / 2, box.y + box.height / 2);
    }
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(art.svg.getScreenCTM().inverse());
  }

  function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function nearest(cells, point) { return cells.slice().sort((a, b) => distance(a, point) - distance(b, point)); }

  // 再次触发时取当前屏幕上的姿态作起点；结束时由原图接管。
  function pulse(node, peak, delay = 0, duration = 420) {
    const property = reduce.matches ? (node.namespaceURI === svgNS ? "fill" : "backgroundColor") : "transform";
    const previous = node.getAnimations();
    const current = getComputedStyle(node)[property];
    previous.forEach(animation => animation.cancel());
    const rest = getComputedStyle(node)[property];
    const accent = rest === "rgb(200, 255, 46)" ? "#eef1f6" : "#c8ff2e";
    return node.animate([
      { [property]: current, easing: "cubic-bezier(.18,.7,.25,1)" },
      { [property]: reduce.matches ? accent : peak, offset: .38, easing: "cubic-bezier(.4,0,.25,1)" },
      { [property]: rest }
    ], { delay, duration: reduce.matches ? 220 : duration, fill: "backwards" });
  }

  // 位移以整幅图的方向计算，然后转回每块自身的坐标。
  function nudge(cell, dx, dy, angle = 0, delay = 0) {
    if (bursts.has(cell)) return;
    const m = cell.matrix;
    pulse(cell.rect, 'translate(' + (m.a * dx + m.b * dy) + 'px,' +
      (m.c * dx + m.d * dy) + 'px) rotate(' + angle + 'deg)', delay);
  }

  function restore(cell) {
    const parts = bursts.get(cell);
    if (!parts) return;
    for (const part of parts) {
      part.getAnimations().forEach(animation => animation.cancel());
      part.remove();
    }
    cell.rect.style.visibility = "";
    bursts.delete(cell);
  }

  // 四个碎片共用原方块的底色和坐标；重击已有碎片时直接续播。
  function fracture(cell, delay) {
    if (reduce.matches) { pulse(cell.rect, "none", delay); return; }
    let parts = bursts.get(cell);
    const half = cell.size / 2;
    if (!parts) {
      const start = getComputedStyle(cell.rect).transform;
      cell.rect.getAnimations().forEach(animation => animation.cancel());
      parts = [];
      for (let i = 0; i < 4; i++) {
        const part = cell.rect.cloneNode(false);
        part.setAttribute("x", (i % 2) * half);
        part.setAttribute("y", Math.floor(i / 2) * half);
        part.setAttribute("width", half);
        part.setAttribute("height", half);
        part.style.transform = start;
        cell.anchor.append(part);
        parts.push(part);
      }
      cell.rect.style.visibility = "hidden";
      bursts.set(cell, parts);
    }
    let last;
    parts.forEach((part, i) => {
      const x = i % 2 ? 1 : -1;
      const y = i < 2 ? -1 : 1;
      const current = getComputedStyle(part).transform;
      part.getAnimations().forEach(animation => animation.cancel());
      part.style.removeProperty("transform");
      last = part.animate([
        { transform: current, easing: "cubic-bezier(.16,.75,.28,1)" },
        { transform: 'translate(' + x * half + 'px,' + y * half + 'px) rotate(' + x * y * 22 + 'deg)', offset: .4, easing: "cubic-bezier(.42,0,.22,1)" },
        { transform: "none" }
      ], { delay, duration: 540, fill: "backwards" });
    });
    last.onfinish = () => {
      if (last.playState === "finished") restore(cell);
    };
  }

  const hero = drawings.get("hero-grid");
  gridButton.disabled = false;
  let press = null;
  let suppressClick = false;
  let returning = null;
  let hovered = new Set();
  let sweepPoint = null;
  let sweptCells = new Map();

  // 检测整段鼠标轨迹，快扫时也能依次击碎沿途的方块。
  function sweepGrid(point, grabbedCell) {
    const start = sweepPoint ?? point;
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const stagger = Math.min(64, Math.sqrt(lengthSquared) * .16);
    const nearby = new Map();

    for (const cell of hero.cells) {
      if (cell === grabbedCell) continue;
      const x = cell.x - start.x;
      const y = cell.y - start.y;
      const progress = lengthSquared ? Math.max(0, Math.min(1, (x * dx + y * dy) / lengthSquared)) : 0;
      const awayX = x - progress * dx;
      const awayY = y - progress * dy;
      const offset = Math.hypot(awayX, awayY);
      const reach = cell.size * 2.7;
      if (offset >= reach) continue;

      // 扫过中心即碎裂，擦过边缘则向外让开。离开附近后才能再次触发。
      const hit = offset <= cell.size * .85;
      const previous = sweptCells.get(cell);
      const delay = progress * stagger;
      if (hit && previous !== "shatter" && !bursts.has(cell)) {
        fracture(cell, delay);
      } else if (!hit && !previous) {
        const force = cell.size * (.45 + .72 * (1 - offset / reach));
        nudge(cell, awayX / offset * force, awayY / offset * force, 0, delay);
      }
      if (distance(cell, point) < reach) {
        nearby.set(cell, hit || previous === "shatter" ? "shatter" : "yield");
      }
    }
    sweptCells = nearby;
    sweepPoint = point;
  }

  // 短按、按住扫过和静止长按各自触发。触屏长按前仍可原生滑动。
  function dragPose(cell, dx, dy, scale) {
    const m = cell.matrix;
    return 'translate(' + (m.a * dx + m.b * dy) + 'px,' + (m.c * dx + m.d * dy) +
      'px) scale(' + scale + ')';
  }
  function releasePress(animate = true) {
    sweepPoint = null;
    sweptCells.clear();
    if (!press) return;
    const { cell, mode, timer, pointerId, nextAnchor } = press;
    press = null;
    clearTimeout(timer);
    if (gridButton.hasPointerCapture(pointerId)) gridButton.releasePointerCapture(pointerId);
    if (mode !== "drag") return;
    gridButton.classList.remove("holding");
    const from = getComputedStyle(cell.rect).transform;
    cell.rect.style.removeProperty("transform");
    cell.rect.style.removeProperty("fill");
    hero.svg.insertBefore(cell.anchor, nextAnchor);
    if (animate && !reduce.matches) {
      const spring = cell.rect.animate([
        { transform: from, easing: "cubic-bezier(.25,.75,.25,1)" },
        { transform: "none", offset: .70 },
        { transform: "scale(.96)", offset: .82 },
        { transform: "none" }
      ], { duration: 410 });
      returning = spring;
      const done = () => {
        if (returning !== spring) return;
        returning = null;
        if (press?.mode !== "drag") gridButton.classList.remove("manipulated");
      };
      spring.onfinish = spring.oncancel = done;
    } else gridButton.classList.remove("manipulated");
  }
  gridButton.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    releasePress(false);
    suppressClick = false;
    const start = pointAt(hero, event);
    const cell = nearest(hero.cells, start)[0];
    const state = { cell, start, pointerId: event.pointerId, mode: "pending", x: event.clientX, y: event.clientY };
    press = state;
    if (event.pointerType === "mouse") {
      sweepPoint = start;
      gridButton.setPointerCapture(event.pointerId);
    }
    state.timer = setTimeout(() => {
      if (press !== state) return;
      state.mode = "drag";
      suppressClick = true;
      restore(cell);
      state.nextAnchor = cell.anchor.nextElementSibling;
      hero.svg.append(cell.anchor);
      cell.rect.getAnimations().forEach(a => a.cancel());
      cell.rect.style.fill = "#c8ff2e";
      cell.rect.style.transform = dragPose(cell, 0, 0, reduce.matches ? 1 : 1.12);
      gridButton.classList.add("holding", "manipulated");
      gridButton.setPointerCapture(state.pointerId);
    }, 310);
  });
  gridButton.addEventListener("pointermove", event => {
    if (!event.isPrimary || (press && press.pointerId !== event.pointerId)) return;
    const mouse = event.pointerType === "mouse";
    const mousePressed = mouse && (event.buttons & 1) !== 0;
    if (press && mouse && !mousePressed) releasePress();
    if (press?.mode === "pending") {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 7) return;
      suppressClick = true;
      if (!mouse) {
        releasePress(false);
        return;
      }
      clearTimeout(press.timer);
      press.mode = "sweep";
    }
    if (event.pointerType === "touch" && press?.mode !== "drag") return;

    const point = pointAt(hero, event);
    if (press?.mode === "drag") {
      const dx = point.x - press.start.x, dy = point.y - press.start.y;
      const pull = 1 / (1 + Math.hypot(dx, dy) / 180);
      press.cell.rect.style.transform = dragPose(press.cell, dx * pull, dy * pull, reduce.matches ? 1 : 1.12);
      if (mousePressed) sweepGrid(point, press.cell);
    } else if (mousePressed) {
      sweepGrid(point);
    } else {
      if (sweepPoint) releasePress(false);
      hoverGrid(point);
    }
  });
  gridButton.addEventListener("touchmove", event => {
    if (press?.mode === "drag" && event.touches.length === 1 && event.cancelable) event.preventDefault();
  }, { passive: false });
  gridButton.addEventListener("contextmenu", event => { if (press) event.preventDefault(); });
  gridButton.addEventListener("pointerleave", () => {
    hovered.clear();
    if (!press || !gridButton.hasPointerCapture(press.pointerId)) releasePress(false);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    gridButton.addEventListener(type, event => { if (!press || press.pointerId === event.pointerId) releasePress(); });
  }
  window.addEventListener("blur", () => releasePress(false));

  gridButton.addEventListener("click", event => {
    if (suppressClick && event.detail !== 0) return;
    const ordered = nearest(hero.cells, pointAt(hero, event));
    const origin = ordered[0];
    for (const [i, cell] of ordered.filter(c => distance(c, origin) <= origin.size * 4.5).slice(0, 9).entries()) {
      fracture(cell, i === 0 ? 0 : i <= 4 ? 50 : 100);
    }
  });

  // 同一个方块每次鼠标经过只被轻推一次，移开后可以再次触发。
  function hoverGrid(point) {
    const nearby = hero.cells.filter(cell => distance(cell, point) <= cell.size * 3.7);
    for (const cell of nearby) {
      if (hovered.has(cell)) continue;
      const d = distance(cell, point);
      const force = cell.size * .5 * (1 - d / (cell.size * 3.7));
      nudge(cell, (cell.x - point.x) / (d || 1) * force, d ? (cell.y - point.y) / d * force : -force, 0, d * .65);
    }
    hovered = new Set(nearby);
  }

  // 图形进入视口后展开；整幅图离开后才重新备好，避免边缘抖动时重播。
  function revealOnEntry(node, prepare, play, settle) {
    let stage = "";
    function setStage(next) {
      if (stage === next) return;
      stage = next;
      if (next === "ready") prepare();
      else if (next === "playing") play();
      else settle();
    }
    setStage(reduce.matches ? "still" : "ready");
    const watch = new IntersectionObserver(([entry]) => {
      if (reduce.matches) setStage("still");
      else if (!entry.isIntersecting) setStage("ready");
      else if (entry.intersectionRatio >= .52) setStage("playing");
    }, { threshold: [0, .52] });
    watch.observe(node);
    reduce.addEventListener("change", () => {
      setStage("still");
      watch.unobserve(node);
      watch.observe(node);
    });
  }

  // 按最终图形的行序将每一块映回同一个实心方形，碎开后落到设计坐标。
  for (const [index, name] of ["rigorous", "divergent", "restless"].entries()) {
    const art = drawings.get(name);
    const box = art.svg.viewBox.baseVal;
    const side = 212, left = box.x + 48, top = box.y + (box.height - side) / 2;
    const seed = document.createElementNS(svgNS, "rect");
    for (const [key, value] of Object.entries({ x: left, y: top, width: side, height: side })) seed.setAttribute(key, value);
    seed.classList.add("seed-square");
    art.svg.append(seed);
    const sorted = art.cells.slice().sort((a, b) => a.y - b.y);
    const rows = Math.round(Math.sqrt(sorted.length));
    const pieces = [];
    for (let row = 0; row < rows; row++) {
      const band = sorted.slice(Math.round(row * sorted.length / rows), Math.round((row + 1) * sorted.length / rows))
        .sort((a, b) => a.x - b.x);
      band.forEach((cell, col) => {
        const x = left + side * (col + .5) / band.length;
        const y = top + side * (row + .5) / rows;
        const m = cell.matrix;
        function pose(px, py, angle, sx, sy) {
          const dx = px - cell.x, dy = py - cell.y;
          return 'translate(' + (m.a * dx + m.b * dy) + 'px,' + (m.c * dx + m.d * dy) +
            'px) rotate(' + angle + 'deg) scale(' + sx + ',' + sy + ')';
        }
        const angle = -Math.atan2(m.b, m.a) * 180 / Math.PI;
        const start = pose(x, y, angle, side / band.length / cell.size, side / rows / cell.size);
        const spreadX = (x - left - side / 2) * .40;
        const spreadY = (y - top - side / 2) * .40;
        const burst = pose(x + spreadX, y + spreadY, angle + (col - row) * 2, 1, 1);
        pieces.push({ cell, start, burst, lag: Math.hypot(spreadX, spreadY) * 1.25 });
      });
    }
    function showSeed(on) {
      seed.style.display = on ? "" : "none";
      for (const {cell} of pieces) {
        cell.rect.getAnimations().forEach(a => a.cancel());
        cell.rect.style.visibility = on ? "hidden" : "";
      }
    }
    revealOnEntry(art.svg, () => showSeed(true), () => {
      showSeed(false);
      for (const {cell, start, burst, lag} of pieces) {
        cell.rect.animate([
          { transform: start, offset: 0 },
          { transform: start, offset: 154 / 1310, easing: "cubic-bezier(.2,.8,.3,1)" },
          { transform: burst, offset: 365 / 1310 },
          { transform: burst, offset: 865 / 1310, easing: "cubic-bezier(.25,.65,.2,1)" },
          { transform: "none" }
        ], { duration: 1310, delay: index * 48 + lag, fill: "backwards" });
      }
    }, () => showSeed(false));
  }

  function svgNode(tag, attrs = {}) {
    const node = document.createElementNS(svgNS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }

  // 接缝穿过视口中线时按实际方向传递，始终绕各自中心旋转。
  const help = drawings.get("help-trail").cells;
  const contact = drawings.get("contact-trail").cells;
  const byY = cells => cells.slice().sort((a, b) => a.y - b.y);
  const el = selector => document.querySelector(selector);
  // 高屏与单列版的帮助内容会居中下移，按真实留白续上首个可见方块。
  const helpScreen = el("#help");
  const bridge = svgNode("svg", { class: "help-bridge", "aria-hidden": "true", focusable: "false" });
  helpScreen.append(bridge);
  function fitHelpBridge() {
    const rail = el(".help-entry-near").getClientRects().length ? el(".help-entry-near") : el(".help-entry");
    const artBox = el(".help-trail").getBoundingClientRect();
    const first = byY(help).find(cell => {
      const box = cell.rect.getBoundingClientRect();
      return box.left >= artBox.left - 1 && box.right <= artBox.right + 1 && box.top >= artBox.top - 1;
    });
    bridge.replaceChildren();
    if (!first) return;
    const origin = bridge.getBoundingClientRect();
    function center(node) {
      const b = node.getBoundingClientRect();
      return { x: b.x + b.width / 2 - origin.x, y: b.y + b.height / 2 - origin.y };
    }
    const a = center(rail), b = center(first.rect);
    const steps = Math.max(1, Math.round(distance(a, b) / Math.max(22, rail.offsetWidth * 2.8)));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = a.x + (b.x - a.x) * t * t * (3 - 2 * t);
      const y = a.y + (b.y - a.y) * t;
      const size = rail.offsetWidth * (1 - t) + first.size * drawings.get("help-trail").svg.getScreenCTM().a * t;
      bridge.append(svgNode("rect", { x: x - size / 2, y: y - size / 2, width: size, height: size,
        transform: 'rotate(' + (13 * Math.cos(i * 1.45)) + ' ' + x + ' ' + y + ')' }));
    }
  }
  const bridgeResize = new ResizeObserver(fitHelpBridge);
  bridgeResize.observe(helpScreen);
  bridgeResize.observe(el(".help-trail"));
  // 只按布局补齐原摄影尾链与页边接点之间的静态装饰。
  const portrait = el(".portrait-trail");
  const photoSection = el("#photography");
  const extension = svgNode("svg", { class: "photo-bridge", "aria-hidden": "true", focusable: "false" });
  photoSection.append(extension);
  function fitPhotoBridge() {
    const origin = extension.getBoundingClientRect();
    const tail = portrait.lastElementChild.getBoundingClientRect();
    const seam = el(".photo-before").getBoundingClientRect();
    const x = tail.left + tail.width / 2 - origin.left, y = tail.top + tail.height / 2 - origin.top;
    const endX = seam.left + seam.width / 2 - origin.left, endY = seam.top + seam.height / 2 - origin.top;
    extension.replaceChildren();
    if (endY <= y) return;
    // 单列版先转入正文右侧的空白，再向下连接 Help。
    const narrow = matchMedia("(max-width: 850px)").matches;
    const bend = narrow ? Math.min(endY, el(".photography .project-copy").getBoundingClientRect().top - origin.top - 8) : endY;
    const path = svgNode("path", { d: 'M ' + x + ' ' + y + ' Q ' + endX + ' ' + y + ' ' +
      endX + ' ' + bend + ' L ' + endX + ' ' + endY });
    const length = path.getTotalLength(), size = el(".photo-before").offsetWidth;
    const steps = Math.round(length / Math.max(22, size * 2.8));
    for (let i = 1; i < steps; i++) {
      const p = path.getPointAtLength(length * i / steps);
      extension.append(svgNode("rect", { x: p.x - size / 2, y: p.y - size / 2, width: size, height: size,
        transform: 'rotate(' + (16 * Math.cos(i * 1.45)) + ' ' + p.x + ' ' + p.y + ')' }));
    }
  }
  const photoResize = new ResizeObserver(fitPhotoBridge);
  photoResize.observe(photoSection);
  photoResize.observe(portrait);
  const seams = [
    { next: el("#help"), mobileEnd: el(".help-entry-near"), nodes: [el(".photo-before"), el(".photo-exit"), el(".help-entry"), byY(help)[0].rect] },
    { next: el("#contact"), mobileStart: el(".help-exit-near"), mobileEnd: el(".contact-entry-near"), nodes: [byY(help).at(-1).rect, el(".help-exit"), el(".contact-entry"), byY(contact)[0].rect] }
  ];
  const threshold = seam => seam.next.getBoundingClientRect().top - innerHeight / 2;
  function resetSeams() { seams.forEach(seam => { seam.previous = threshold(seam); }); }
  resetSeams();
  window.addEventListener("resize", resetSeams);
  window.addEventListener("scroll", () => {
    for (const seam of seams) {
      const now = threshold(seam);
      const down = now < 0;
      if (down !== (seam.previous < 0) && Math.abs(now) < innerHeight / 2) {
        const nodes = seam.nodes.slice();
        if (seam.mobileEnd.getClientRects().length) {
          if (seam.mobileStart) nodes[0] = seam.mobileStart;
          nodes[3] = seam.mobileEnd;
        }
        if (!down) nodes.reverse();
        nodes.forEach((node, i) => {
          const box = node.getBoundingClientRect();
          if (box.bottom >= 0 && box.top <= innerHeight)
            pulse(node, 'rotate(' + (down ? 10 : -10) + 'deg) scale(1.1)', i * 36, 280);
        });
      }
      seam.previous = now;
    }
  }, { passive: true });

  // 仅在首次看到首页时提示一次。离屏、切后台或改变动效偏好时还原。
  let hinted = false;
  function clearArea(area) {
    for (const cell of bursts.keys()) if (area.contains(cell.rect)) restore(cell);
    area.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
    if (area.contains(gridButton)) { releasePress(false); hovered.clear(); }
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) clearArea(entry.target);
      else if (!hinted && entry.target === gridButton) {
        hinted = true;
        if (!reduce.matches) {
          const box = hero.svg.viewBox.baseVal;
          nearest(hero.cells, { x: box.x + box.width * .1, y: box.y }).slice(0, 4)
            .forEach((cell, i) => nudge(cell, -6, -7, -5, i * 40));
        }
      }
    }
  });
  const areas = [...drawings.values()].map(art => art === hero ? gridButton : art.svg);
  areas.push(...document.querySelectorAll(".seam-cell"));
  areas.forEach(area => observer.observe(area));
  document.addEventListener("visibilitychange", () => { if (document.hidden) areas.forEach(clearArea); });
  reduce.addEventListener("change", () => areas.forEach(clearArea));
})();

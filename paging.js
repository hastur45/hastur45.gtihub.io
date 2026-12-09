(() => {
  const pages = [...document.querySelectorAll(".screen")];
  const root = document.documentElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const controls = document.querySelector(".page-controls");
  const wheelThreshold = 38;
  const edgeTolerance = 2;

  let animationFrame = 0;
  let targetIndex = null;
  let lastWheelAt = -Infinity;
  let previousDelta = 0;
  let lastTurnAt = -Infinity;
  let gesturePeak = 0;
  let gestureLow = Infinity;
  let wheelDistance = 0;
  let wheelConsumed = false;

  root.classList.add("paging");

  // 首屏离开视口中心后显示固定导航，同时兼容直接打开页内链接。
  function updateControls() {
    controls.hidden = pages[0].getBoundingClientRect().bottom > root.clientHeight / 2;
  }
  window.addEventListener("scroll", updateControls, { passive: true });
  window.addEventListener("resize", updateControls);
  window.addEventListener("pageshow", updateControls);
  updateControls();

  // 以实际滚动位置为准，键盘、触控和拖动滚动条可以交替使用。
  function scrollTopOf(page) {
    const top = page.getBoundingClientRect().top + window.scrollY;
    return Math.min(top, root.scrollHeight - root.clientHeight);
  }

  function visiblePage() {
    const scrollTop = window.scrollY;
    const index = pages.findLastIndex(page => scrollTopOf(page) <= scrollTop + edgeTolerance);
    return Math.max(0, index);
  }

  function readingBounds(index) {
    const page = pages[index];
    const top = scrollTopOf(page);
    return { top, bottom: top + Math.max(0, page.offsetHeight - root.clientHeight) };
  }

  function canRead(bounds, direction) {
    if (bounds.bottom - bounds.top <= edgeTolerance) return false;
    return direction > 0
      ? window.scrollY < bounds.bottom - edgeTolerance
      : window.scrollY > bounds.top + edgeTolerance;
  }

  // 先快速移动，再逐渐减速。显式导航落定后将焦点移到目标区块。
  function goTo(index, focus = false) {
    const page = pages[index];
    if (!page) return;
    cancelAnimationFrame(animationFrame);
    const start = window.scrollY;
    const destination = scrollTopOf(page);
    const distance = destination - start;
    if (reducedMotion.matches || Math.abs(distance) <= edgeTolerance) {
      window.scrollTo(0, destination);
      finishTurn(page, focus);
      return;
    }

    targetIndex = index;
    root.classList.add("turning");
    const duration = Math.min(500, Math.max(260, (Math.abs(distance) / root.clientHeight) * 380));
    const startedAt = performance.now();

    function move(now) {
      const progress = Math.min((now - startedAt) / duration, 1);
      const eased = 1 - (1 - progress) ** 3;
      window.scrollTo(0, start + (scrollTopOf(page) - start) * eased);
      if (progress < 1) {
        animationFrame = requestAnimationFrame(move);
      } else {
        finishTurn(page, focus);
      }
    }

    animationFrame = requestAnimationFrame(move);
  }

  function finishTurn(page, focus) {
    animationFrame = 0;
    targetIndex = null;
    root.classList.remove("turning");
    if (focus) page.focus({ preventScroll: true });
  }

  // 同向衰减的惯性只翻一次；再次发力或反向可直接接下一屏。
  window.addEventListener("wheel", event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey ||
        !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;

    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientHeight : 1;
    const delta = event.deltaY * unit;
    const amount = Math.abs(delta);
    const previous = Math.abs(previousDelta);
    const direction = Math.sign(delta);
    const now = performance.now();
    // 过滤同一次手势的尾段。只有停顿、反向或明显的第二次加力才重新计数。
    const fresh = now - lastWheelAt > 150 || direction !== Math.sign(previousDelta);
    const renewed = wheelConsumed && now - lastTurnAt > 180 &&
      gestureLow < gesturePeak * .48 && amount >= Math.max(14, gestureLow * 2.2) && amount > previous * 1.25;
    if (fresh || renewed) {
      wheelDistance = 0;
      wheelConsumed = false;
      gesturePeak = 0;
      gestureLow = Infinity;
    }
    if (amount >= gesturePeak) {
      gesturePeak = amount;
      gestureLow = amount;
    } else {
      gestureLow = Math.min(gestureLow, amount);
    }
    lastWheelAt = now;
    previousDelta = delta;
    if (wheelConsumed) return;

    const index = targetIndex ?? visiblePage();
    const bounds = readingBounds(index);
    // 高于窗口的页面先读到边缘，连续滚动仍可从边缘翻页。
    if (targetIndex !== null && bounds.bottom - bounds.top > edgeTolerance) return;
    if (targetIndex === null && canRead(bounds, direction)) {
      const next = Math.min(bounds.bottom, Math.max(bounds.top, window.scrollY + delta));
      window.scrollTo(0, next);
      if (next === (direction > 0 ? bounds.bottom : bounds.top)) {
        wheelConsumed = true;
        lastTurnAt = now;
      }
      return;
    }

    wheelDistance += delta;
    if (Math.abs(wheelDistance) < wheelThreshold) return;
    wheelConsumed = true;
    lastTurnAt = now;
    goTo(index + direction);
  }, { passive: false });

  // 翻页键和页内导航共用减速动画。触屏滑动交给浏览器的滚动吸附。
  const keyDirection = { ArrowDown: 1, ArrowUp: -1, PageDown: 1, PageUp: -1, " ": 1 };
  window.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        event.target.closest("input, textarea, select, button:not(.hero-grid), [contenteditable]") ||
        (event.key === " " && event.target.closest(".hero-grid"))) return;

    const direction = event.shiftKey && event.key === " " ? -1 : keyDirection[event.key];
    const endpoint = event.key === "Home" ? 0 : event.key === "End" ? pages.length - 1 : null;
    if (endpoint === null && !direction) return;
    event.preventDefault();
    if (animationFrame || event.repeat) return;

    if (endpoint !== null) {
      goTo(endpoint, true);
      return;
    }

    const index = visiblePage();
    const bounds = readingBounds(index);
    if (canRead(bounds, direction)) {
      const distance = event.key.startsWith("Arrow") ? 72 : root.clientHeight * 0.82;
      window.scrollTo(0, Math.min(bounds.bottom, Math.max(bounds.top, window.scrollY + direction * distance)));
      return;
    }

    goTo(index + direction, true);
  });

  document.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey) return;
    const link = event.target.closest('a[href^="#"]');
    if (!link) return;
    const index = pages.findIndex(page => "#" + page.id === link.hash);
    if (index === -1) return;

    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, "", link.hash);
    goTo(index, true);
  });

  window.addEventListener("popstate", () => {
    const index = pages.findIndex(page => "#" + page.id === location.hash);
    goTo(Math.max(0, index), true);
  });
})();

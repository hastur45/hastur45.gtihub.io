(() => {
  const pages = [...document.querySelectorAll(".screen")];
  const root = document.documentElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const wheelThreshold = 42;
  const wheelIdleTime = 20;
  const edgeTolerance = 2;

  let animationFrame = 0;
  let wheelTimeout = 0;
  let wheelDistance = 0;
  let wheelMode = "";
  let reading = null;

  root.classList.add("paging");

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

    root.classList.add("turning");
    const duration = Math.min(850, Math.max(520, (Math.abs(distance) / root.clientHeight) * 640));
    const startedAt = performance.now();

    function move(now) {
      const progress = Math.min((now - startedAt) / duration, 1);
      const eased = 1 - (1 - progress) ** 4;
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
    root.classList.remove("turning");
    if (focus) page.focus({ preventScroll: true });
  }

  // 触控板的惯性事件归入同一个手势；读长内容时滚到边缘再等待下一次滑动。
  function resetWheel() {
    wheelMode = "";
    wheelDistance = 0;
    reading = null;
  }

  window.addEventListener("wheel", event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey ||
        !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;

    event.preventDefault();
    clearTimeout(wheelTimeout);
    wheelTimeout = setTimeout(resetWheel, wheelIdleTime);
    if (animationFrame) wheelMode = "turn";
    if (wheelMode === "turn") return;

    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientHeight : 1;
    const delta = event.deltaY * unit;
    const direction = Math.sign(delta);

    if (!wheelMode) {
      const index = visiblePage();
      const bounds = readingBounds(index);
      if (canRead(bounds, direction)) {
        wheelMode = "read";
        reading = bounds;
      } else {
        wheelDistance += delta;
        if (Math.abs(wheelDistance) < wheelThreshold) return;
        wheelMode = "turn";
        goTo(index + Math.sign(wheelDistance));
        return;
      }
    }

    const target = Math.min(reading.bottom, Math.max(reading.top, window.scrollY + delta));
    window.scrollTo(0, target);
  }, { passive: false });

  // 翻页键和页内导航共用减速动画。触屏滑动交给浏览器的滚动吸附。
  const keyDirection = { ArrowDown: 1, ArrowUp: -1, PageDown: 1, PageUp: -1, " ": 1 };
  window.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        event.target.closest("input, textarea, select, button, [contenteditable]")) return;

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

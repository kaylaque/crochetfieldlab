const slides = [...document.querySelectorAll('.slide')];
const previous = document.getElementById('previous-slide');
const next = document.getElementById('next-slide');
const status = document.getElementById('slide-status');
let current = 0;

function render(index, moveFocus = false) {
  current = Math.max(0, Math.min(slides.length - 1, index));
  slides.forEach((slide, i) => {
    slide.classList.toggle('is-active', i === current);
    slide.inert = i !== current;
  });
  previous.disabled = current === 0;
  next.disabled = current === slides.length - 1;
  status.textContent = `${current + 1} / ${slides.length}`;
  history.replaceState(null, '', `#slide-${current + 1}`);
  if (moveFocus) {
    const heading = slides[current].querySelector('h1, h2');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

function readHash() {
  const match = /^#slide-([1-9]\d*)$/.exec(location.hash);
  const index = match ? Number(match[1]) - 1 : -1;
  render(index >= 0 && index < slides.length ? index : 0);
}
previous.addEventListener('click', () => render(current - 1, true));
next.addEventListener('click', () => render(current + 1, true));
window.addEventListener('hashchange', readHash);
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.target.closest('input, textarea, select, [contenteditable]')) return;
  if (!['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Home') render(0, true);
  else if (event.key === 'End') render(slides.length - 1, true);
  else render(current + (['ArrowRight', 'PageDown'].includes(event.key) ? 1 : -1), true);
});

document.documentElement.classList.add('presenting');
readHash();

import './style.css'

// Live readout of the viewport width and a few computed sizes, so you can see
// values changing between breakpoints while you resize the preview.
const out = document.querySelector('#readout')
const watch = [...document.querySelectorAll('[data-watch]')]

function update() {
  const rows = [`viewport: ${window.innerWidth}px`]
  for (const el of watch) {
    const prop = el.dataset.watch
    rows.push(`${el.dataset.label}: ${getComputedStyle(el)[prop]}`)
  }
  out.textContent = rows.join('   ·   ')
}

window.addEventListener('resize', update)
update()

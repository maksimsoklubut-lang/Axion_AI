// Two fine silk-like surfaces. Geometry is static, redrawn only on resize/theme change.
export function paint(canvas) {
  const { width: w, height: h } = canvas.getBoundingClientRect()
  if (!w || !h) return
  const d = Math.min(devicePixelRatio || 1.5, 2)
  canvas.width = w * d
  canvas.height = h * d
  const c = canvas.getContext('2d')
  c.scale(d, d)
  let light = document.documentElement.dataset.theme === 'light'
  const k = Math.min(1, w / 970)
  for (let side of [0, 1]) {
    c.save()
    if (side) {
      c.translate(w, h)
      c.rotate(Math.PI)
    }
    const grad = c.createLinearGradient(0, 0, w * 0.5, 0)
    const color = light ? '234,25,48' : '255,32,55'
    for (let [x, a] of [
      [0, 0.88],
      [0.24, 1],
      [0.5, 0.7],
      [0.78, 0.18],
      [1, 0],
    ])
      grad.addColorStop(x, 'rgba(' + color + ',' + a + ')')
    c.strokeStyle = grad
    for (let j = 0; j < 3; j++) {
      const n = j === 0 ? 105 : 45
      for (let i = 0; i < n; i++) {
        const a = i / n
        c.beginPath()
        for (let q = 0; q <= 180; q++) {
          const x = q / 180
          const y =
            (Math.sin(x * 6 - 1.6 + side * 0.4 + a * 1.65 + j * 0.34) * 51 +
              Math.sin(x * 9 + 0.12 + a * 0.7) * 21 +
              (a - 0.5) * (125 - 100 * Math.sin(x * 5 + 0.05 + j * 0.36)) +
              j * 6 -
              20) *
            (1 - x ** 2)
          const yy = h / 2 + y * k
          if (!q) c.moveTo(0, yy)
          else c.lineTo(x * w * 0.5, yy)
        }
        c.globalAlpha = (j === 0 ? 0.12 + 0.31 * a ** 4 : 0.077) * (light ? 0.55 : 1)
        c.lineWidth = j === 0 ? 0.7 : 0.55
        c.stroke()
      }
    }
    c.restore()
  }
}

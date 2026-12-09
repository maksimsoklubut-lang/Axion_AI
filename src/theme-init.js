try {
  const root = document.documentElement;
  for (const [key, fallback] of Object.entries({
    theme: 'dark',
    accent:'violet',lite:'false',
    font: 'normal',
    density: 'normal',
    motion: 'full',
    reduce: 'false',
    numbers: 'false',
  })) {
    root.dataset[key] = localStorage.getItem('axion-pref-' + key) || fallback;
  }
} catch {
  /* The default theme works with storage disabled. */
}

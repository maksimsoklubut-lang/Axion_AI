try {
  const root = document.documentElement;
  for (const [key, fallback] of Object.entries({
    theme: 'dark', interface: 'simple',
    accent:'violet',lite:'false',
    font: 'normal',
    density: 'normal',
    motion: 'full',
    reduce: 'false',
    numbers: 'false',
  })) {
    const value=localStorage.getItem('axion-pref-' + key) || fallback;
    root.dataset[key] = key==='interface'&&value!=='advanced'?'simple':value;
  }
} catch {
  /* The default theme works with storage disabled. */
}

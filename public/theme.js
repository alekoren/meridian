// Runs before the first paint, so a saved theme does not flash the system one. The panel sets everything else itself.
try {
  const s = JSON.parse(localStorage.getItem('meridian:settings') || '{}'), d = document.documentElement.dataset;
  if (s.theme === 'dark' || s.theme === 'light') d.theme = s.theme;
  if (s.oled === true) d.oled = 'true';
} catch { /* no storage or a damaged copy: the system theme */ }

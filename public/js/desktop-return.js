(async () => {
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  const response = await fetch('/auth/desktop/fragment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(params)),
  }).catch(() => null);
  location.replace(response?.ok ? '/auth/desktop/return' : '/auth/desktop/cancelled');
})();

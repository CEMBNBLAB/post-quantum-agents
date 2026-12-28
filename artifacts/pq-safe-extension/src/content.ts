// Carries messages between the page's provider and the background worker.
window.addEventListener('message', (event) => {
  // Top frame only: an embedded frame never reaches the wallet.
  if (window !== window.top || event.source !== window || event.data?.target !== 'pqa-content') return;
  const { id, method, params } = event.data;
  const answer = (payload: object) => window.postMessage({ target: 'pqa-inpage', id, ...payload }, window.location.origin);
  chrome.runtime.sendMessage({ type: 'rpc', method, params }).then(
    (result) => answer(result ?? { error: { code: -32603, message: 'No answer from the wallet.' } }),
    () => answer({ error: { code: 4900, message: 'The wallet was reloaded. Refresh the page.' } }),
  );
});

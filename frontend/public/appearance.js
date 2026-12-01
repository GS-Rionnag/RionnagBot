// Applied before the first paint, so a chosen appearance never flashes.
try {
	const appearance = localStorage.getItem('rionnag-appearance');
	if (appearance === 'light' || appearance === 'dark') {
		document.documentElement.dataset.appearance = appearance;
	}
} catch {
	// System colors are the default when browser storage is unavailable.
}
